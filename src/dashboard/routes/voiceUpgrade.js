export function rejectUpgrade(socket, statusLine, extraHeaders = '') {
  const safe = (fn) => { try { fn(); } catch {  } };


  safe(() => socket.once('error', () => {}));
  if (socket.writable && !socket.destroyed) {
    safe(() => socket.write(`HTTP/1.1 ${statusLine}\r\n${extraHeaders}\r\n`));
  }
  safe(() => socket.destroy());
}
