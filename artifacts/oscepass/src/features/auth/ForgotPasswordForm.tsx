import { useState } from 'react';
import { ArrowRight } from 'lucide-react';
import { useForm } from 'react-hook-form';
import { Link } from 'wouter';
import { appUrl, authClient, authErrorMessage } from '@/lib/auth-client';
import { usePageMeta } from '@/lib/usePageMeta';
import { zodResolver } from '@/lib/zodResolver';
import { AuthShell } from './AuthShell';
import { Field } from './components/Field';
import { FormAlert } from './components/FormAlert';
import { forgotPasswordSchema, type ForgotPasswordValues } from './schemas';

export function ForgotPasswordForm() {
  usePageMeta('Reset your password', 'Request a link to reset your password.');
  const [sent, setSent] = useState(false);
  const [message, setMessage] = useState('');
  const form = useForm<ForgotPasswordValues>({ resolver: zodResolver(forgotPasswordSchema), defaultValues: { email: '' } });

  async function onSubmit(values: ForgotPasswordValues) {
    setMessage('');
    // Always show the same confirmation for valid requests: never reveal whether the address has an account.
    const { error } = await authClient.requestPasswordReset({ email: values.email, redirectTo: appUrl('/reset-password') });
    if (error && (error.status === 429 || (error.status ?? 0) >= 500)) {
      setMessage(authErrorMessage(error));
      return;
    }
    setSent(true);
  }

  return (
    <AuthShell
      eyebrow="Account recovery"
      title="Forgot your password?"
      intro="Enter your e-mail address and we will send you a link to choose a new one."
      onSubmit={sent ? undefined : form.handleSubmit(onSubmit)}
      footer={<Link href="/login">Back to log in</Link>}
    >
      {sent ? (
        <div className="notice" role="status">If an account exists for that address, a reset link is on its way. Check your inbox and spam folder. It expires in one hour.</div>
      ) : (
        <>
          <FormAlert message={message} />
          <Field id="auth-email" type="email" label="Email address" autoComplete="email" registration={form.register('email')} error={form.formState.errors.email?.message} />
          <button className="btn btn-primary" type="submit" disabled={form.formState.isSubmitting}>{form.formState.isSubmitting ? 'Sending…' : 'Send reset link'} <ArrowRight size={15} /></button>
        </>
      )}
    </AuthShell>
  );
}
