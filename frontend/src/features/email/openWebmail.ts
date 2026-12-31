// "Open webmail": signs the account owner into their mailbox in the standalone Zoiko Mail product
// without typing a password. Zoiko Mail mints a single-use SSO session and returns a ready-to-open URL.
import { mailApi } from '@/lib/mail-api';

export async function openWebmail(mailboxId: string): Promise<void> {
  // Open the tab now (inside the click) so pop-up blockers allow it, then point it at webmail.
  const tab = window.open('about:blank', '_blank');
  try {
    const { redirectUrl } = await mailApi.webmailTicket(mailboxId);
    if (tab) tab.location.href = redirectUrl;
    else window.location.href = redirectUrl;
  } catch (err) {
    tab?.close();
    throw err;
  }
}
