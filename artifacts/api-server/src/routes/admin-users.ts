import { accounts, authLockouts, db, sessions, users, verifications } from "@workspace/db";
import type { Role } from "@workspace/auth-shared";
import { hashPassword } from "better-auth/crypto";
import { and, eq } from "drizzle-orm";
import { randomBytes } from "node:crypto";
import { Router, type IRouter, type Request } from "express";
import { z } from "zod/v4";
import { env, isOriginAllowed } from "../config/env";
import { resetPasswordMessage } from "../emails/templates";
import { writeAudit } from "../lib/audit";
import { sendError } from "../lib/errors";
import { clearLockout, isLocked, normaliseEmail } from "../lib/lockout";
import { isMailConfigured, sendEmail } from "../lib/mailer";
import { requirePermission } from "../middlewares/rbac";

const router: IRouter = Router();

const setPasswordBodySchema = z.object({
  newPassword: z
    .string()
    .min(10, "Password must be at least 10 characters.")
    .max(128, "Password must be at most 128 characters."),
});

const resetLinkBodySchema = z.object({
  sendEmail: z.boolean().optional().default(false),
});

function canManageTarget(actor: { id: string; role: Role }, target: { id: string; role: Role }): { ok: true } | { ok: false; status: number; code: string; message: string } {
  if (actor.id === target.id) {
    return {
      ok: false,
      status: 400,
      code: "cannot_manage_self",
      message: "Change your own password from your Account settings page.",
    };
  }
  if ((target.role === "superadmin" || target.role === "admin") && actor.role !== "superadmin") {
    return {
      ok: false,
      status: 403,
      code: "forbidden",
      message: "Only a superadmin can manage administrator passwords.",
    };
  }
  return { ok: true };
}

function resolveFrontendOrigin(req: Request): string {
  const origin = req.get("origin");
  if (origin && isOriginAllowed(origin)) {
    return origin.replace(/\/$/, "");
  }
  return env.appOrigin.replace(/\/$/, "");
}

async function loadTargetUser(userId: string) {
  const [target] = await db
    .select({
      id: users.id,
      name: users.name,
      email: users.email,
      role: users.role,
      status: users.status,
    })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  return target ?? null;
}

router.get(
  "/users/:userId/security",
  requirePermission("users:reset-password"),
  async (req, res) => {
    const target = await loadTargetUser(String(req.params.userId));
    if (!target) {
      return void sendError(res, 404, "not_found", "User not found.");
    }
    const authz = canManageTarget(req.auth!.user, target);
    if (!authz.ok) {
      return void sendError(res, authz.status, authz.code, authz.message);
    }

    const [[lockout], [cred]] = await Promise.all([
      db
        .select({ failedCount: authLockouts.failedCount, lockedUntil: authLockouts.lockedUntil })
        .from(authLockouts)
        .where(eq(authLockouts.email, normaliseEmail(target.email)))
        .limit(1),
      db
        .select({ id: accounts.id })
        .from(accounts)
        .where(and(eq(accounts.userId, target.id), eq(accounts.providerId, "credential")))
        .limit(1),
    ]);

    const locked = isLocked(lockout, new Date());
    res.json({
      id: target.id,
      email: target.email,
      role: target.role,
      status: target.status,
      isLocked: locked,
      lockedUntil: locked && lockout?.lockedUntil ? lockout.lockedUntil.toISOString() : null,
      failedCount: lockout?.failedCount ?? 0,
      hasCredentialPassword: Boolean(cred),
    });
  },
);

router.post(
  "/users/:userId/password",
  requirePermission("users:reset-password"),
  async (req, res) => {
    const parsed = setPasswordBodySchema.safeParse(req.body);
    if (!parsed.success) {
      const msg = parsed.error.issues[0]?.message ?? "Invalid password.";
      return void sendError(res, 400, "validation_error", msg);
    }

    const target = await loadTargetUser(String(req.params.userId));
    if (!target) {
      return void sendError(res, 404, "not_found", "User not found.");
    }
    const actor = req.auth!.user;
    const authz = canManageTarget(actor, target);
    if (!authz.ok) {
      return void sendError(res, authz.status, authz.code, authz.message);
    }

    const passwordHash = await hashPassword(parsed.data.newPassword);

    await db.transaction(async (tx) => {
      const [cred] = await tx
        .select({ id: accounts.id })
        .from(accounts)
        .where(and(eq(accounts.userId, target.id), eq(accounts.providerId, "credential")))
        .limit(1);

      if (cred) {
        await tx
          .update(accounts)
          .set({ password: passwordHash })
          .where(eq(accounts.id, cred.id));
      } else {
        await tx.insert(accounts).values({
          userId: target.id,
          accountId: target.id,
          providerId: "credential",
          password: passwordHash,
        });
      }

      // Revoke all active sessions so the user must sign in with the new password.
      await tx.delete(sessions).where(eq(sessions.userId, target.id));
    });

    await clearLockout(target.email);
    await writeAudit({
      actorId: actor.id,
      action: "admin.password_reset",
      entityType: "user",
      entityId: target.id,
      ip: req.ip,
    });

    res.json({
      status: "ok",
      sessionsRevoked: true,
      lockoutCleared: true,
    });
  },
);

router.post(
  "/users/:userId/reset-link",
  requirePermission("users:reset-password"),
  async (req, res) => {
    const parsed = resetLinkBodySchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return void sendError(res, 400, "validation_error", "Invalid request.");
    }

    const target = await loadTargetUser(String(req.params.userId));
    if (!target) {
      return void sendError(res, 404, "not_found", "User not found.");
    }
    const actor = req.auth!.user;
    const authz = canManageTarget(actor, target);
    if (!authz.ok) {
      return void sendError(res, authz.status, authz.code, authz.message);
    }

    const token = randomBytes(24).toString("base64url");
    const expiresAt = new Date(Date.now() + 60 * 60 * 1000);

    await db.insert(verifications).values({
      identifier: `reset-password:${token}`,
      value: target.id,
      expiresAt,
    });

    const resetUrl = `${resolveFrontendOrigin(req)}/reset-password?token=${encodeURIComponent(token)}`;
    let emailed = false;
    let mailError: string | null = null;

    if (parsed.data.sendEmail) {
      if (!isMailConfigured()) {
        mailError = "E-mail transport is not configured on the server (set SMTP_USER and SMTP_PASS in Render).";
      } else {
        try {
          await sendEmail(
            target.email,
            `Reset your ${env.APP_NAME} password`,
            resetPasswordMessage(target.name, resetUrl),
            { userId: target.id, templateKey: "admin_reset_password" },
          );
          emailed = true;
        } catch (err) {
          mailError = err instanceof Error ? err.message : "Failed to send reset e-mail.";
        }
      }
    }

    await writeAudit({
      actorId: actor.id,
      action: "admin.reset_link_created",
      entityType: "user",
      entityId: target.id,
      after: { emailed, requestedEmail: parsed.data.sendEmail, mailError },
      ip: req.ip,
    });

    res.status(201).json({
      url: resetUrl,
      expiresAt: expiresAt.toISOString(),
      emailed,
      mailConfigured: isMailConfigured(),
      mailError,
    });
  },
);

router.post(
  "/users/:userId/unlock",
  requirePermission("users:reset-password"),
  async (req, res) => {
    const target = await loadTargetUser(String(req.params.userId));
    if (!target) {
      return void sendError(res, 404, "not_found", "User not found.");
    }
    const actor = req.auth!.user;
    const authz = canManageTarget(actor, target);
    if (!authz.ok) {
      return void sendError(res, authz.status, authz.code, authz.message);
    }

    await clearLockout(target.email);
    await writeAudit({
      actorId: actor.id,
      action: "admin.lockout_cleared",
      entityType: "user",
      entityId: target.id,
      ip: req.ip,
    });

    res.json({ status: "ok" });
  },
);

export default router;
