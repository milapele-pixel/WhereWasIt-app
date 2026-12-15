function encodeText(text) {
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function wrapBase64(value) {
  return value.match(/.{1,76}/g)?.join("\r\n") || "";
}

// Each encoded word must fit on one header line without splitting a Unicode character.
function subjectHeader(subject) {
  const words = [];
  let part = "";
  for (const char of subject) {
    if (encodeText(part + char).length > 56) {
      words.push(part);
      part = "";
    }
    part += char;
  }
  words.push(part);
  return words.map(word => "=?UTF-8?B?" + encodeText(word) + "?=").join("\r\n ");
}

function matchMessage(report, draft, photo) {
  if (!/^[^\s@,;<>"]+@[^\s@,;<>"]+$/.test(report.email) || !/^[\w-]+$/.test(report.ref))
    throw new Error("Check the recipient and reference.");
  const boundary = "wherewasit-" + crypto.randomUUID();
  const file = report.ref + "-found-item.jpg";
  const lines = [
    "X-Unsent: 1",
    "To: " + report.email.replace(/[\r\n]/g, ""),
    "Subject: " + subjectHeader(draft.subject),
    "MIME-Version: 1.0",
    'Content-Type: multipart/mixed; boundary="' + boundary + '"',
    "",
    "--" + boundary,
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "",
    wrapBase64(encodeText(draft.body.replace(/\r?\n/g, "\r\n"))),
    "--" + boundary,
    'Content-Type: image/jpeg; name="' + file + '"',
    'Content-Disposition: attachment; filename="' + file + '"',
    "Content-Transfer-Encoding: base64",
    "",
    wrapBase64(photo.split(",")[1]),
    "--" + boundary + "--",
    "",
  ];
  return lines.join("\r\n");
}

export function downloadMatchDraft(report, draft, photo) {
  const link = document.createElement("a");
  const message = matchMessage(report, draft, photo);
  link.href = URL.createObjectURL(new Blob([message], { type: "message/rfc822" }));
  link.download = report.ref + (report.verified ? "-pickup.eml" : "-possible-match.eml");
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 30000);
}

const composeScope = "https://www.googleapis.com/auth/gmail.compose";
let identityReady;
let session;

export function prepareGmail() {
  if (!identityReady) {
    identityReady = new Promise(resolve => {
      const script = document.createElement("script");
      script.src = "https://accounts.google.com/gsi/client";
      script.onload = () => resolve(true);
      script.onerror = () => {
        identityReady = null;
        resolve(false);
      };
      document.head.append(script);
    });
  }
  return identityReady;
}

function requestAccess(clientId) {
  if (session?.clientId === clientId && session.until > Date.now()) return session.token;
  return new Promise((resolve, reject) => {
    const oauth = window.google.accounts.oauth2;
    const denied = () => reject(new Error("Gmail access was not granted. Please try again."));
    const client = oauth.initTokenClient({
      client_id: clientId,
      scope: composeScope,
      include_granted_scopes: false,
      error_callback: denied,
      callback: result => {
        if (result.error || !result.access_token || !oauth.hasGrantedAllScopes(result, composeScope)) return denied();
        session = {
          clientId,
          token: result.access_token,
          until: Date.now() + (Number(result.expires_in) - 60) * 1000,
        };
        resolve(session.token);
      },
    });
    client.requestAccessToken();
  });
}

export async function createGmailDraft(clientId, report, draft, photo) {
  if (!window.google?.accounts?.oauth2) {
    prepareGmail();
    throw new Error("Google sign-in is unavailable. Try again or download the email with photo.");
  }
  const raw = encodeText(matchMessage(report, draft, photo))
    .replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
  const token = await requestAccess(clientId);
  const uncertain = () => { throw new Error("Save unconfirmed. Check Gmail Drafts before trying again."); };
  const response = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/drafts", {
    method: "POST",
    headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
    body: JSON.stringify({ message: { raw } }),
    signal: AbortSignal.timeout(30000),
    redirect: "error",
  }).catch(uncertain);
  if (response.status === 401) session = null;
  if (response.status >= 500) uncertain();
  if (!response.ok) throw new Error("Gmail could not save the draft. Check Gmail API access and try again.");
  const result = await response.json().catch(uncertain);
  return result?.id || uncertain();
}
