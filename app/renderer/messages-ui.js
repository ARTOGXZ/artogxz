'use strict';
/* global pai, el, toast, PaiMessageTags, app, history */
// Drafted emails and WhatsApp messages under an answer (renderer/messagetags.js). Editable;
// nothing is sent until the user presses Send (an email, from their Gmail) or sends it in WhatsApp.

function messageCards(wrap, m) {
  for (const d of m.messages || []) {
    const card = el('div', 'confirm-card draft-card message-card');
    if (d.sent) {
      card.append(el('div', 'confirm-done', `✓ ${d.sent}`));
      wrap.append(card);
      continue;
    }
    const isMail = d.kind !== 'whatsapp';
    card.append(el('div', 'confirm-title', isMail ? '✉️ Email draft' : '💬 WhatsApp draft'));
    const to = el('input', 'field');
    to.placeholder = isMail ? 'name@example.com' : 'Number with country code, e.g. +91 98765 43210 (or leave empty)';
    to.value = d.to || '';
    const subject = el('input', 'field');
    subject.placeholder = 'Subject';
    subject.value = d.subject || '';
    const body = el('textarea', 'field');
    body.rows = Math.min(12, Math.max(4, String(d.body).split('\n').length + 1));
    body.value = d.body;
    const keep = () => { d.to = to.value; d.subject = subject.value; d.body = body.value; try { pai.saveChat(history); } catch { /* not saved */ } };
    for (const f of [to, subject, body]) f.onchange = keep;
    // Labelled fields: To (and Subject for an email).
    const labelled = (name, field) => { const l = el('label', 'msg-field'); l.append(el('span', 'msg-label', name), field); return l; };
    card.append(labelled(isMail ? 'To' : 'To', to));
    // The model wrote an address or number the user never gave: left empty instead (messagetags.js).
    if (d.guessed && !to.value) card.append(el('div', 'msg-note', `You didn't give ${isMail ? 'an address' : 'a number'}, so I left it empty rather than guess. Type it in.`));
    if (isMail) card.append(labelled('Subject', subject));
    card.append(body);
    // Gaps the model left for the user ("[Manager's Name]", "[Your Name]"): listed under the text,
    // kept up to date while typing, and asked about before sending.
    const gapsNote = el('div', 'msg-gaps');
    const gaps = () => PaiMessageTags.placeholders(`${subject.value}\n${body.value}`);
    const showGaps = () => { const g = gaps(); gapsNote.hidden = !g.length; gapsNote.textContent = g.length ? `Fill in: ${g.join(', ')}` : ''; };
    body.addEventListener('input', showGaps);
    subject.addEventListener('input', showGaps);
    showGaps();
    card.append(gapsNote);
    const row = el('div', 'confirm-actions');
    const copy = el('button', 'btn ghost', 'Copy');
    copy.onclick = async () => { try { await navigator.clipboard.writeText(body.value); toast('Copied', 'ok', 1500); } catch { toast('Couldn\'t copy', 'error'); } };
    if (isMail) {
      const send = el('button', 'btn', 'Send');
      send.disabled = !(app.accounts && app.accounts.gmail);
      send.title = send.disabled ? 'Connect Gmail in Settings → Mail & Calendar to send from here' : 'Send from your Gmail';
      send.onclick = async () => {
        keep();
        if (!to.value.trim()) { toast('Add who it goes to.', 'error'); to.focus(); return; }
        const left = gaps();
        if (left.length && !window.confirm(`The email still has ${left.join(', ')} in it. Send it anyway?`)) { body.focus(); return; }
        if (!window.confirm(`Send this email to ${to.value.trim()} from your Gmail?`)) return;
        send.disabled = true;
        const r = await pai.sendMail(to.value, subject.value, body.value);
        toast(r.ok ? r.message : `Not sent: ${r.message}`, r.ok ? 'ok' : 'error', 4000);
        if (r.ok) {
          d.sent = r.message;
          card.replaceChildren(el('div', 'confirm-done', `✓ ${r.message}`));
          try { pai.saveChat(history); } catch { /* not saved */ }
        } else send.disabled = false;
      };
      const gmail = el('button', 'btn ghost', 'Open in Gmail');
      gmail.onclick = () => { keep(); window.open(PaiMessageTags.gmailCompose(d)); };
      row.append(send, gmail, copy);
    } else {
      const wa = el('button', 'btn', 'Open in WhatsApp');
      wa.onclick = async () => {
        keep();
        if (PaiMessageTags.localNumber(to.value)) { toast('Add the country code to the number, e.g. +91 98765 43210.', 'error', 4500); to.focus(); return; }
        if (!PaiMessageTags.whatsappNumber(to.value)) {
          // No number: WhatsApp opens, the text is copied, and the user picks the chat and pastes.
          try { await navigator.clipboard.writeText(body.value); } catch { /* not copied */ }
          toast('WhatsApp is opening: pick the chat and paste the message (it is copied).', 'info', 5000);
        }
        window.open(PaiMessageTags.whatsappLink(d));
      };
      row.append(wa, copy);
    }
    card.append(row, el('div', 'draft-sub', isMail ? 'Nothing is sent until you press Send.' : 'WhatsApp Web opens in Aeva\'s browser with the message typed in; you press Send there. Sign in once with your phone.'));
    wrap.append(card);
  }
}

Object.assign(window, { messageCards });
