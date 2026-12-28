import { describe, expect, it, vi } from 'vitest';
import { createWorkerChannel, WORKER_STOPPED, type WorkerLike } from './channel';
import { failureReply, type FromWorker, type ToWorker } from './protocol';

class FakeWorker implements WorkerLike {
  sent: ToWorker[] = [];
  onmessage: ((event: MessageEvent<FromWorker>) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  onmessageerror: ((event: MessageEvent) => void) | null = null;

  postMessage(message: ToWorker): void {
    this.sent.push(message);
  }

  reply(msg: FromWorker): void {
    this.onmessage?.({ data: msg } as MessageEvent<FromWorker>);
  }

  crash(): void {
    this.onerror?.({ preventDefault: () => undefined } as ErrorEvent);
  }
}

const setup = () => {
  const worker = new FakeWorker();
  const onMessage = vi.fn();
  const onDead = vi.fn();
  const channel = createWorkerChannel(worker, { onMessage, onDead });
  return { worker, channel, onMessage, onDead };
};

const request = (id: number): ToWorker => ({
  type: 'request',
  id,
  method: 'GET',
  path: '/graph',
  body: undefined,
});

describe('createWorkerChannel', () => {
  it('answers each call with the reply that carries its id', async () => {
    const { worker, channel } = setup();
    const a = channel.call(request);
    const b = channel.call(request);
    const [first, second] = worker.sent as { id: number }[];
    worker.reply({ type: 'response', id: second?.id ?? 0, status: 200, body: 'b' });
    worker.reply({ type: 'response', id: first?.id ?? 0, status: 200, body: 'a' });
    await expect(a).resolves.toMatchObject({ body: 'a' });
    await expect(b).resolves.toMatchObject({ body: 'b' });
  });

  it('passes messages that are not replies on', () => {
    const { worker, onMessage } = setup();
    worker.reply({ type: 'changed' });
    expect(onMessage).toHaveBeenCalledWith({ type: 'changed' });
  });

  it('fails waiting calls when the Worker dies, and later calls at once', async () => {
    const { worker, channel, onDead } = setup();
    const waiting = channel.call(request);
    worker.crash();
    await expect(waiting).rejects.toThrow(WORKER_STOPPED);
    expect(onDead).toHaveBeenCalledTimes(1);

    const sentBefore = worker.sent.length;
    await expect(channel.call(request)).rejects.toThrow(WORKER_STOPPED);
    expect(worker.sent).toHaveLength(sentBefore); // never posted
    expect(channel.isDead()).toBe(true);
  });

  it('treats an unreadable message as a dead Worker', async () => {
    const { worker, channel } = setup();
    const waiting = channel.call(request);
    worker.onmessageerror?.({} as MessageEvent);
    await expect(waiting).rejects.toThrow(WORKER_STOPPED);
  });
});

describe('failureReply', () => {
  it('answers every call, so the page never waits forever', () => {
    expect(failureReply(request(1), 'boom')).toMatchObject({
      type: 'response',
      id: 1,
      status: 500,
    });
    expect(failureReply({ type: 'export', id: 2 }, 'boom')).toEqual({
      type: 'exported',
      id: 2,
      error: 'boom',
    });
    expect(failureReply({ type: 'markdown', id: 3 }, 'boom')).toEqual({
      type: 'markdownFiles',
      id: 3,
      files: [],
      error: 'boom',
    });
    expect(failureReply({ type: 'close', id: 4 }, 'boom')).toEqual({ type: 'closed', id: 4 });
    expect(failureReply({ type: 'init', readOnly: false, suggestedName: 'x' }, 'boom')).toBeNull();
  });
});
