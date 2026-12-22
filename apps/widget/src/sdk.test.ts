import { describe, expect, it, vi } from 'vitest';

import { bootSdk, emptyState, installQueue, NOT_READY, type WidgetHost } from './sdk';

function fakeWindow(): Window {
  return {} as Window;
}

function host(): WidgetHost & { log: string[] } {
  const log: string[] = [];
  return {
    log,
    open: () => log.push('open'),
    close: () => log.push('close'),
    toggle: () => log.push('toggle'),
    show: () => log.push('show'),
    hide: () => log.push('hide'),
    send: (kind, text) => log.push(`send:${kind}:${text}`),
    showMessage: (kind, text) => log.push(`show:${kind}:${text}`),
  };
}

describe('W3 $cn queue', () => {
  it('queues calls made before boot and executes them after load', () => {
    const target = fakeWindow();
    const sdk = installQueue(target);
    const onOpened = vi.fn();
    sdk.push(['on', 'chat:opened', onOpened]);
    sdk.push(['do', 'chat:open']);
    expect(sdk.q).toHaveLength(2);

    expect(() => sdk.is('chat:opened')).toThrow(NOT_READY);
    expect(() => sdk.get('session:identifier')).toThrow(NOT_READY);

    const widget = host();
    const live = bootSdk(target, widget, emptyState());
    expect(widget.log).toEqual(['open']);
    expect(onOpened).toHaveBeenCalledOnce();
    expect(live.is('chat:opened')).toBe(true);
    expect(target.$cn?.q).toBeUndefined();
  });

  it('throws a clear error from is/get before ready, even on a fresh window', () => {
    const target = fakeWindow();
    installQueue(target);
    expect(() => target.$cn!.is('chat:opened')).toThrow(/not ready/i);
    expect(() => target.$cn!.get('session:identifier')).toThrow(/not ready/i);
  });

  it('runs push immediately after boot', () => {
    const target = fakeWindow();
    installQueue(target);
    const widget = host();
    const live = bootSdk(target, widget);
    live.push(['do', 'chat:open']);
    live.push(['do', 'chat:close']);
    expect(widget.log).toEqual(['open', 'close']);
    expect(live.is('chat:opened')).toBe(false);
  });
});
