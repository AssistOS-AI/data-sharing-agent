import { lookup } from 'node:dns/promises';
import { get } from 'node:https';
import { BlockList, isIP } from 'node:net';
import { Readable } from 'node:stream';

const excludedIPv4 = new BlockList();
for (const [address, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
  ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
  ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24],
  ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4]
]) excludedIPv4.addSubnet(address, bits);

const globalIPv6 = new BlockList();
globalIPv6.addSubnet('2000::', 3, 'ipv6');
const excludedIPv6 = new BlockList();
for (const [address, bits] of [['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20]]) {
  excludedIPv6.addSubnet(address, bits, 'ipv6');
}

export async function fetchPublicCatalog(url, { headers, signal } = {}) {
  const { hostname, protocol, username, password, port } = url;
  if (protocol !== 'https:' || username || password || port || isIP(hostname.replace(/^\[|\]$/g, ''))) {
    throw new Error('Enter a public HTTPS catalog URL with a DNS hostname.');
  }
  const addresses = await lookup(hostname, { all: true });
  const isPublic = ({ address, family }) => family === 4
    ? !excludedIPv4.check(address)
    : globalIPv6.check(address, 'ipv6') && !excludedIPv6.check(address, 'ipv6');
  if (!addresses.length || !addresses.every(isPublic)) throw new Error('The catalog must resolve to public addresses.');
  const pinned = addresses[0];
  return new Promise((resolve, reject) => {
    const request = get(url, {
      headers,
      signal,
      autoSelectFamily: false,
      lookup: (_hostname, _options, callback) => callback(null, pinned.address, pinned.family)
    }, (response) => {
      if (response.statusCode !== 200) {
        response.destroy();
        reject(new Error(`The public catalog returned HTTP ${response.statusCode}.`));
        return;
      }
      resolve(new Response(Readable.toWeb(response)));
    });
    request.once('error', reject);
  });
}
