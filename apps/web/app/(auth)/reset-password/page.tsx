import type { Metadata } from 'next';
import { ResetPasswordForm } from '@/components/auth-forms';

export const metadata: Metadata = { title: 'Set a new password' };

export default async function ResetPasswordPage({ searchParams }: { searchParams: Promise<{ token?: string }> }) {
  return <ResetPasswordForm token={(await searchParams).token} />;
}
