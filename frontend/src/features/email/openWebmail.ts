// "Open webmail": signs the account owner into a mailbox without typing its password.
// The single-use ticket travels in the URL fragment, so it never reaches server logs.
import { mailApi } from '@/lib/mail-api';

export async function openWebmail(mailboxId: string): Promise<void> {
  const base = process.env.NEXT_PUBLIC_WEBMAIL_URL || '/webmail';
  // Open the tab now (inside the click) so pop-up blockers allow it, then point it at webmail.
  const tab = window.open('about:blank', '_blank');
  try {
    const { ticket } = await mailApi.webmailTicket(mailboxId);
    const url = `${base}#sso=${encodeURIComponent(ticket)}`;
    if (tab) tab.location.href = url;
    else window.location.href = url;
  } catch (err) {
    tab?.close();
    throw err;
  }
}
