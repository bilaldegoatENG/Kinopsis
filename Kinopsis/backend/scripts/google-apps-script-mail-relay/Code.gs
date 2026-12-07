/**
 * Kinopsis Gmail relay for Render Free.
 *
 * Deploy this project as a Web app that executes as the owning Gmail account. Store the
 * shared secret in Script Properties as KINOPSIS_MAIL_RELAY_TOKEN. The backend sends it
 * over HTTPS in the JSON request body; never place it in frontend code.
 */
function authorizeKinopsisMailRelay() {
  // Run once in the Apps Script editor to grant permission to send email.
  return MailApp.getRemainingDailyQuota();
}

function doPost(e) {
  try {
    const rawBody = e && e.postData && e.postData.contents || '{}';
    if (rawBody.length > 32000) {
      return jsonResponse({ ok: false, error: 'invalid_request' });
    }
    const expectedToken = PropertiesService.getScriptProperties()
      .getProperty('KINOPSIS_MAIL_RELAY_TOKEN') || '';
    const body = JSON.parse(rawBody);

    if (expectedToken.length < 32 || !constantTimeEquals(String(body.token || ''), expectedToken)) {
      return jsonResponse({ ok: false, error: 'unauthorized' });
    }

    const to = String(body.to || '').trim();
    const subject = String(body.subject || '').trim();
    const text = String(body.text || '');
    if (!isValidEmail(to) || !subject || !text) {
      return jsonResponse({ ok: false, error: 'invalid_request' });
    }

    if (MailApp.getRemainingDailyQuota() < 1) {
      return jsonResponse({ ok: false, error: 'daily_quota_exceeded' });
    }

    MailApp.sendEmail({
      to: to,
      subject: subject,
      body: text,
      name: 'Kinopsis'
    });
    return jsonResponse({ ok: true });
  } catch (err) {
    // Do not log request content, recipient addresses, passwords, or verification codes.
    console.error('Kinopsis mail relay failed.');
    return jsonResponse({ ok: false, error: 'send_failed' });
  }
}

function jsonResponse(value) {
  return ContentService.createTextOutput(JSON.stringify(value))
    .setMimeType(ContentService.MimeType.JSON);
}

function isValidEmail(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

function constantTimeEquals(a, b) {
  let mismatch = a.length ^ b.length;
  const length = Math.max(a.length, b.length);
  for (let i = 0; i < length; i++) {
    mismatch |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  }
  return mismatch === 0;
}
