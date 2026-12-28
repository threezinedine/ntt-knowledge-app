import { isIP } from 'node:net';
import { hostname as machineHostname } from 'node:os';
import type { ApiErrorBody } from '@km/core';
import type { FastifyInstance } from 'fastify';

/** Loopback names are always allowed. */
export const LOOPBACK_HOSTS = ['localhost', '127.0.0.1', '[::1]'] as const;

/** Set by `tailscale funnel` (the public internet), never by `tailscale serve`. */
export const FUNNEL_HEADER = 'tailscale-funnel-request';

/** Strips the port from a Host header, keeping bracketed IPv6 literals intact. */
export function hostnameOf(hostHeader: string): string {
  const host = hostHeader.trim().toLowerCase();
  if (host.startsWith('[')) return host.slice(0, host.indexOf(']') + 1);
  const colon = host.lastIndexOf(':');
  return (colon === -1 ? host : host.slice(0, colon)).replace(/\.$/, '');
}

/** An IP address can't be DNS-rebound: a page can only reach it under that address. */
function isIpLiteral(hostname: string): boolean {
  if (hostname.startsWith('[') && hostname.endsWith(']')) return isIP(hostname.slice(1, -1)) === 6;
  return isIP(hostname) === 4;
}

export type HostMatcher = (hostname: string) => boolean;

/**
 * Which hostnames the hub answers to: loopback, IP literals, Tailscale names
 * (`*.ts.net`, from `tailscale serve`), this machine's name (the MagicDNS
 * short name) and KM_ALLOWED_HOSTS, where `*.example.lan` matches any
 * subdomain of example.lan.
 */
export function createHostMatcher(
  extraHosts: readonly string[],
  machineName: string = machineHostname(),
): HostMatcher {
  const exact = new Set<string>(LOOPBACK_HOSTS);
  const suffixes = ['.ts.net'];
  const machine = machineName.trim().toLowerCase();
  if (machine !== '') {
    exact.add(machine);
    exact.add(machine.split('.')[0] ?? machine);
  }
  for (const raw of extraHosts) {
    const host = raw.trim().toLowerCase();
    if (host.startsWith('*.')) suffixes.push(host.slice(1));
    else if (host !== '') exact.add(host);
  }
  return (hostname) => {
    const name = hostname.toLowerCase().replace(/\.$/, '');
    if (name === '') return false;
    return exact.has(name) || isIpLiteral(name) || suffixes.some((s) => name.endsWith(s));
  };
}

function errorBody(
  code: ApiErrorBody['error']['code'],
  message: string,
  reason?: ApiErrorBody['error']['reason'],
): ApiErrorBody {
  return { error: { code, message, ...(reason !== undefined ? { reason } : {}) } };
}

/**
 * DNS-rebinding defence: a malicious page can point its own domain at
 * 127.0.0.1 and then read the API "same-origin". Browsers still send the
 * attacker's hostname in `Host`, so only accept hostnames we know. Requests
 * through `tailscale funnel` (the public internet) are refused outright: the
 * hub has no sign-in, so only the owner's tailnet may reach it.
 */
export function registerHostGuard(app: FastifyInstance, allowed: HostMatcher): void {
  app.addHook('onRequest', async (request, reply) => {
    if (request.headers[FUNNEL_HEADER] !== undefined) {
      await reply
        .status(403)
        .send(
          errorBody(
            'FORBIDDEN',
            'This hub has no sign-in, so it refuses Tailscale Funnel (the public internet). ' +
              'Use `tailscale serve` (your tailnet only) instead of `tailscale funnel`.',
            'HUB_FUNNEL',
          ),
        );
      return;
    }
    const host = request.headers.host;
    if (host !== undefined && allowed(hostnameOf(host))) return;
    await reply
      .status(403)
      .send(
        errorBody(
          'FORBIDDEN_HOST',
          `Host "${host ?? ''}" is not allowed. Add it to KM_ALLOWED_HOSTS ` +
            '(*.ts.net, IP addresses and this machine’s name are allowed already).',
        ),
      );
  });
}
