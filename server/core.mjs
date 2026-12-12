import {createHmac, timingSafeEqual, randomInt} from 'node:crypto';
import {createConnection} from 'node:net';

export const statuses = {
  received: 'Alındı', review: 'İncelemede', approved: 'Onaylandı',
  rejected: 'Reddedildi', resolved: 'Çözüldü'
};
export const transitions = {
  received: ['review','rejected'], review: ['approved','rejected'],
  approved: ['resolved'], rejected: [], resolved: []
};
export const issueCode = () => String(randomInt(1_000_000)).padStart(6, '0');
export const digest = (secret, id, code) => createHmac('sha256', secret).update(id + ':' + code).digest('hex');
export const matches = (stored, given) => timingSafeEqual(Buffer.from(stored,'hex'), Buffer.from(given,'hex'));
export function scanClam(data, host = 'clamav') {
  return new Promise((resolve, reject) => {
    const socket = createConnection(3310, host);
    let response = '';
    const fail = (error) => { socket.destroy(); reject(error); };
    socket.setTimeout(25_000, () => fail(new Error('ClamAV timeout')));
    socket.on('error', fail);
    socket.once('connect', () => {
      socket.write('zINSTREAM\0');
      for (let offset = 0; offset < data.length; offset += 65536) {
        const chunk = data.subarray(offset, offset + 65536);
        const length = Buffer.alloc(4);
        length.writeUInt32BE(chunk.length);
        socket.write(length);
        socket.write(chunk);
      }
      socket.write(Buffer.alloc(4));
    });
    socket.on('data', (chunk) => {
      response += chunk.toString();
      if (response.length > 4096) return fail(new Error('ClamAV response limit'));
      if (!response.includes('\0')) return;
      socket.destroy();
      if (response === 'stream: OK\0') resolve('clean');
      else if (/^stream: [^\r\n\0]+ FOUND\0$/.test(response)) resolve('infected');
      else reject(new Error('ClamAV scan incomplete'));
    });
    socket.on('close', () => reject(new Error('ClamAV disconnected')));
  });
}
export function imageKind(data) {
  if (data.subarray(0,3).equals(Buffer.from([255,216,255]))) return 'image/jpeg';
  if (data.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex'))) return 'image/png';
  return null;
}
