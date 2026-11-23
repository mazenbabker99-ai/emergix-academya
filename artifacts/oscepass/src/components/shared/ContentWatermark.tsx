/**
 * ContentWatermark — Professional DRM-style content protection layer.
 *
 * Renders a tiled, semi-transparent diagonal watermark overlay with the
 * user's email and the current date. Also attaches JS guards to block
 * keyboard shortcuts (Ctrl+C/A/P/S/U, F12, DevTools hotkeys) and disables
 * the right-click context menu while the protected content is mounted.
 *
 * Usage:
 *   <ContentWatermark userEmail="user@example.com">
 *     <YourProtectedContent />
 *   </ContentWatermark>
 */
import { useEffect, useRef, type ReactNode } from 'react';

interface ContentWatermarkProps {
  /** The authenticated user's e-mail, shown in every watermark tile. */
  userEmail?: string | null;
  children: ReactNode;
}

// ─── Watermark tile rendered via CSS canvas technique ─────────────────────────
function WatermarkOverlay({ userEmail }: { userEmail: string }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    // Tile dimensions
    const tileW = 380;
    const tileH = 160;
    canvas.width = tileW;
    canvas.height = tileH;

    // Clear
    ctx.clearRect(0, 0, tileW, tileH);

    // Rotate for diagonal effect
    ctx.save();
    ctx.translate(tileW / 2, tileH / 2);
    ctx.rotate(-Math.PI / 6); // −30°

    // Platform line
    ctx.font = 'bold 13px system-ui, -apple-system, sans-serif';
    ctx.fillStyle = 'rgba(10, 35, 66, 0.095)';
    ctx.textAlign = 'center';
    ctx.fillText('© Emergix Academy', 0, -22);

    // Email line
    ctx.font = '11px system-ui, -apple-system, sans-serif';
    ctx.fillStyle = 'rgba(10, 35, 66, 0.08)';
    // Obfuscate middle chars of email to deter cropping-based theft
    const obfuscated = obfuscateEmail(userEmail);
    ctx.fillText(obfuscated, 0, -4);

    // Date line
    const dateStr = new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
    ctx.font = '10px system-ui, -apple-system, sans-serif';
    ctx.fillStyle = 'rgba(10, 35, 66, 0.07)';
    ctx.fillText(dateStr, 0, 14);

    ctx.restore();

    // Tile the canvas as a CSS pattern on the overlay div
    const dataUrl = canvas.toDataURL();
    const overlay = canvas.parentElement as HTMLDivElement | null;
    if (overlay) {
      overlay.style.backgroundImage = `url(${dataUrl})`;
      overlay.style.backgroundRepeat = 'repeat';
    }
  }, [userEmail]);

  return <canvas ref={canvasRef} style={{ display: 'none' }} aria-hidden="true" />;
}

/** Partially masks the email local-part for deterrence without full removal. */
function obfuscateEmail(email: string): string {
  const atIdx = email.indexOf('@');
  if (atIdx <= 2) return email;
  const local = email.slice(0, atIdx);
  const domain = email.slice(atIdx);
  const visible = local.slice(0, 2);
  const masked = '•'.repeat(Math.min(local.length - 2, 5));
  return `${visible}${masked}${domain}`;
}

// ─── Main exported component ──────────────────────────────────────────────────
export function ContentWatermark({ userEmail, children }: ContentWatermarkProps) {
  const email = userEmail ?? 'Emergix Academy User';

  // ── JS event-based protection ────────────────────────────────────────────
  useEffect(() => {
    // Blocked keyboard combos
    const BLOCKED_KEYS = new Set(['c', 'a', 'p', 's', 'u', 'x']);

    function handleKeyDown(e: KeyboardEvent) {
      const key = e.key.toLowerCase();

      // Block common copy/save/print/select-all shortcuts
      if ((e.ctrlKey || e.metaKey) && BLOCKED_KEYS.has(key)) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }

      // Block DevTools shortcuts
      if (e.key === 'F12') { e.preventDefault(); return; }
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && ['i', 'j', 'c'].includes(key)) {
        e.preventDefault(); return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key === 'F5') { e.preventDefault(); return; }
      // Block PrintScreen
      if (e.key === 'PrintScreen') { e.preventDefault(); return; }
    }

    function handleContextMenu(e: MouseEvent) {
      e.preventDefault();
    }

    function handleDragStart(e: DragEvent) {
      e.preventDefault();
    }

    document.addEventListener('keydown', handleKeyDown, true);
    document.addEventListener('contextmenu', handleContextMenu, true);
    document.addEventListener('dragstart', handleDragStart, true);

    return () => {
      document.removeEventListener('keydown', handleKeyDown, true);
      document.removeEventListener('contextmenu', handleContextMenu, true);
      document.removeEventListener('dragstart', handleDragStart, true);
    };
  }, []);

  return (
    <div
      style={{
        position: 'relative',
        // Disable text selection on the entire protected area
        WebkitUserSelect: 'none',
        MozUserSelect: 'none',
        userSelect: 'none',
        // Disable touch callout (iOS long-press copy menu)
        WebkitTouchCallout: 'none',
      }}
    >
      {/* Actual content */}
      {children}

      {/* Invisible tile canvas (draws the pattern) */}
      {/* Watermark overlay — pointer-events:none so clicks pass through */}
      <div
        aria-hidden="true"
        style={{
          position: 'absolute',
          inset: 0,
          pointerEvents: 'none',
          zIndex: 10,
          borderRadius: 'inherit',
          // backgroundImage is set dynamically by WatermarkOverlay via canvas
        }}
      >
        <WatermarkOverlay userEmail={email} />
      </div>
    </div>
  );
}

/**
 * <PrintGuard /> — renders a global <style> tag that hides the entire page
 * when the user attempts to print (Ctrl+P or File → Print).
 * Mount once at the app root or inside any protected page.
 */
export function PrintGuard() {
  return (
    <style>{`
      @media print {
        body > * { display: none !important; }
        body::after {
          display: block !important;
          content: "Printing is not permitted. This content is protected by Emergix Academy.";
          font-family: system-ui, sans-serif;
          font-size: 1.2rem;
          color: #0a2342;
          text-align: center;
          margin-top: 20vh;
        }
      }
    `}</style>
  );
}
