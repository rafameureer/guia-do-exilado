'use strict';
// GNOME starts Xwayland with -enable-ei-portal: a key sent through XTest then goes to the RemoteDesktop portal and is
// dropped, with no error, until the player allows remote interaction in a system dialog the game can cover.
const fs = require('node:fs');

function xtestBehindPortal(procDir = '/proc') {
  let pids;
  try {
    pids = fs.readdirSync(procDir).filter((n) => /^\d+$/.test(n));
  } catch {
    return false;
  }
  return pids.some((pid) => {
    try {
      const args = fs.readFileSync(`${procDir}/${pid}/cmdline`, 'latin1').split('\0');
      return /(^|\/)Xwayland$/.test(args[0]) && args.includes('-enable-ei-portal');
    } catch {
      return false;
    }
  });
}

let warned = false;

/** The game did not copy the item in time: says why once per run, when the portal is the likely cause. */
function warnCopyBlocked() {
  if (warned || process.platform !== 'linux' || !xtestBehindPortal()) return;
  warned = true;
  const { Notification } = require('electron');
  const { tr } = require('./lang.cjs');
  require('./debug-log.cjs').dlog(
    'cópia: o Xwayland manda as teclas pelo portal (-enable-ei-portal)',
  );
  if (!Notification.isSupported()) return;
  new Notification({
    title: tr(
      'O jogo não recebeu as teclas do Guia',
      'The game did not get the keys from the Guide',
    ),
    body: tr(
      'Se o item estava sob o mouse, o sistema está esperando você permitir a interação remota. O pedido pode estar atrás do jogo: use Alt+Tab, permita e tente de novo.',
      'If the item was under the mouse, the system is waiting for you to allow remote interaction. The request may be behind the game: press Alt+Tab, allow it and try again.',
    ),
  }).show();
}

module.exports = { xtestBehindPortal, warnCopyBlocked };
