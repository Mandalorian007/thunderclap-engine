// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type CrashCheck, installCrashScreen, isOwnError, isOwnRejection } from './crash';

const ORIGIN = 'https://example.github.io';
/** happy-dom's page origin, which `installCrashScreen` reads from `window.location`. */
const HERE = () => window.location.origin;

/** An error whose stack is `stack`, as a browser would write it. */
function withStack(stack: string, name = 'Error', message = 'boom'): Error {
  const e = new Error(message);
  e.name = name;
  e.stack = stack;
  return e;
}

describe('which errors are the page’s own', () => {
  it('counts the bundle, inline code and a desktop shell’s file URLs', () => {
    expect(isOwnError({ message: 'x', filename: `${ORIGIN}/game/assets/i.js` }, ORIGIN)).toBe(true);
    expect(isOwnError({ message: 'x', filename: `${ORIGIN}/game/` }, ORIGIN)).toBe(true);
    expect(isOwnError({ message: 'x', filename: 'file:///app/assets/i.js' }, 'null')).toBe(true);
    expect(isOwnError({ message: 'x', filename: 'app://bundle/i.js' }, 'app://bundle')).toBe(true);
  });

  it('with no file, goes by the error’s stack, and a stackless one is not the page’s', () => {
    const ours = withStack(`Error: boom\n    at f (${ORIGIN}/game/assets/i.js:1:2)`);
    expect(isOwnError({ message: 'x', filename: '', error: ours }, ORIGIN)).toBe(true);
    expect(isOwnError({ message: 'x', filename: '' }, ORIGIN)).toBe(false);
    const evaluated = withStack('Error: boom\n    at <anonymous>:3:9');
    expect(isOwnError({ message: 'x', filename: '', error: evaluated }, ORIGIN)).toBe(false);
  });

  it('ignores extensions, injected scripts, other origins and browser noise', () => {
    for (const filename of [
      'chrome-extension://abc/c.js',
      'safari-web-extension://abc/c.js',
      'user-script:3:10:4',
      'web-inspector://inspector/x.js',
      'https://ads.example/a.js',
      'https://example.github.io.evil.test/a.js',
    ]) {
      expect(isOwnError({ message: 'x', filename }, ORIGIN), filename).toBe(false);
    }
    expect(isOwnError({ message: 'Script error.', filename: '' }, ORIGIN)).toBe(false);
    expect(
      isOwnError(
        {
          message: 'ResizeObserver loop completed with undelivered notifications.',
          filename: `${ORIGIN}/i.js`,
        },
        ORIGIN,
      ),
    ).toBe(false);
    const network = new TypeError('Failed to fetch');
    expect(isOwnError({ message: 'x', filename: `${ORIGIN}/i.js`, error: network }, ORIGIN)).toBe(
      false,
    );
  });

  it('counts a rejection whose stack starts in the page’s scripts, in each engine’s format', () => {
    // V8, WebKit, Firefox.
    expect(isOwnRejection(withStack(`Error: boom\n    at f (${ORIGIN}/a/i.js:1:2)`), ORIGIN)).toBe(
      true,
    );
    expect(isOwnRejection(withStack(`Error: boom\n    at ${ORIGIN}/a/i.js:1:2`), ORIGIN)).toBe(
      true,
    );
    expect(
      isOwnRejection(withStack(`f@${ORIGIN}/a/i.js:1:2\nglobal code@${ORIGIN}/a/`), ORIGIN),
    ).toBe(true);
    expect(isOwnRejection(withStack(`f@${ORIGIN}/a/i.js:1:2\n@${ORIGIN}/a/i.js:9:1`), ORIGIN)).toBe(
      true,
    );
    // Frames without a URL are skipped: the first script URL decides.
    expect(
      isOwnRejection(
        withStack(`Error: boom\n    at JSON.parse (<anonymous>)\n    at f (${ORIGIN}/i.js:1:2)`),
        ORIGIN,
      ),
    ).toBe(true);
    expect(isOwnRejection(withStack(`[native code]\nf@${ORIGIN}/i.js:1:2`), ORIGIN)).toBe(true);
    // A V8 message with an @ in it is not read as a frame.
    expect(
      isOwnRejection(
        withStack('Error: a@chrome-extension://x\n    at f (https://x.test/i.js:1:2)'),
        ORIGIN,
      ),
    ).toBe(false);
  });

  it('ignores stackless, non-object, extension, injected and other-origin rejections', () => {
    const ignored: [string, unknown][] = [
      ['a string', 'a string'],
      ['undefined', undefined],
      ['null', null],
      ['a number', 42],
      ['a plain object', { message: 'nope' }],
      ['stackless', withStack(undefined as unknown as string)],
      ['empty stack', withStack('')],
      ['moz-extension', withStack('Error: boom\n    at g (moz-extension://abc/x.js:1:2)')],
      ['safari extension', withStack('g@safari-web-extension://abc/x.js:1:2')],
      ['user script', withStack(`fetch@user-script:3:10:4\nf@${ORIGIN}/i.js:1:2`)],
      ['web inspector', withStack('g@web-inspector://inspector/x.js:1:2')],
      ['other origin', withStack('Error: boom\n    at g (https://cdn.example/x.js:1:2)')],
      ['page.evaluate', withStack('Error: boom\n    at <anonymous>:1:7')],
    ];
    for (const [label, reason] of ignored)
      expect(isOwnRejection(reason, ORIGIN), label).toBe(false);
  });

  it('drops aborts and network failures even from the page’s own code', () => {
    const own = `\n    at f (${ORIGIN}/i.js:1:2)`;
    expect(isOwnRejection(new DOMException('stop', 'AbortError'), ORIGIN)).toBe(false);
    expect(isOwnRejection(new DOMException('no', 'NotAllowedError'), ORIGIN)).toBe(false);
    expect(isOwnRejection(new DOMException('slow', 'TimeoutError'), ORIGIN)).toBe(false);
    for (const message of [
      'Load failed',
      'Failed to fetch',
      'NetworkError when attempting to fetch resource.',
      'The network connection was lost.',
    ]) {
      expect(isOwnRejection(new TypeError(message), ORIGIN), message).toBe(false);
      expect(
        isOwnRejection(withStack(`TypeError: ${message}${own}`, 'TypeError', message), ORIGIN),
        message,
      ).toBe(false);
    }
    // Any other TypeError from the page's code is the game's.
    expect(
      isOwnRejection(
        withStack(`TypeError: x is undefined${own}`, 'TypeError', 'x is undefined'),
        ORIGIN,
      ),
    ).toBe(true);
  });
});

describe('installCrashScreen', () => {
  let dispose = () => {};
  let warn: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(() => {
    dispose();
    document.body.innerHTML = '';
    warn.mockRestore();
  });

  function setup(
    flushed: boolean | 'throws' = true,
    isFatal?: (reason: unknown, info: CrashCheck) => boolean,
  ) {
    const root = document.createElement('main');
    document.body.appendChild(root);
    const canvas = document.createElement('canvas');
    canvas.tabIndex = 0;
    root.appendChild(canvas);
    let flushes = 0;
    let reloads = 0;
    const screen = installCrashScreen({
      root,
      title: 'A Game',
      flush: () => {
        flushes++;
        if (flushed === 'throws') throw new Error('storage');
        return flushed;
      },
      reload: () => {
        reloads++;
      },
      isFatal,
    });
    dispose = () => screen.dispose();
    return { root, canvas, screen, flushes: () => flushes, reloads: () => reloads };
  }

  it('flushes the save, then shows one card with Reload and Keep playing', () => {
    const t = setup();
    t.screen.report(new Error('a'));
    t.screen.report(new Error('b'));
    expect(t.flushes()).toBe(1);
    expect(t.root.querySelectorAll('.engine-msg')).toHaveLength(1);
    expect(t.root.textContent).toContain('A Game');
    expect(t.root.textContent).toContain('Something went wrong');
    expect(t.root.textContent).toContain('Your progress is saved');
    const buttons = [...t.root.querySelectorAll('button')];
    expect(buttons.map((b) => b.textContent)).toEqual(['Reload', 'Keep playing']);
    buttons[0]!.click();
    expect(t.reloads()).toBe(1);
    buttons[1]!.click();
    expect(t.root.querySelector('.engine-msg')).toBeNull();
    expect(document.activeElement).toBe(t.canvas);
    // Once per page: a later error does not bring it back.
    t.screen.report(new Error('c'));
    expect(t.root.querySelector('.engine-msg')).toBeNull();
  });

  it('a fatal (boot) error offers Reload only and does not promise a save it lacks', () => {
    const t = setup(false);
    t.screen.report(new Error('boot'), { fatal: true });
    expect([...t.root.querySelectorAll('button')].map((b) => b.textContent)).toEqual(['Reload']);
    expect(t.root.textContent).not.toContain('progress is saved');
  });

  it('a flush that throws counts as not saved', () => {
    const t = setup('throws');
    t.screen.report(new Error('x'));
    expect(t.flushes()).toBe(1);
    expect(t.root.textContent).toContain('Something went wrong');
    expect(t.root.textContent).not.toContain('progress is saved');
  });

  it('stays out of the way of the engine’s own fatal screens', () => {
    const t = setup();
    const lost = document.createElement('div');
    lost.className = 'engine-msg';
    t.root.appendChild(lost);
    t.screen.report(new Error('after device loss'));
    expect(t.root.querySelectorAll('.engine-msg')).toHaveLength(1);
    expect(t.screen.shown).toBe(false);
    expect(t.flushes()).toBe(0);
  });

  const rejection = (reason: unknown) => {
    const ev = new Event('unhandledrejection') as PromiseRejectionEvent;
    Object.defineProperty(ev, 'reason', { value: reason });
    window.dispatchEvent(ev);
  };
  const ownError = (message: string) =>
    withStack(`Error: ${message}\n    at f (${HERE()}/assets/i.js:1:2)`, 'Error', message);

  it('catches window errors and unhandled rejections, and ignores noise', () => {
    const t = setup();
    window.dispatchEvent(new ErrorEvent('error', { message: 'Script error.', filename: '' }));
    window.dispatchEvent(new ErrorEvent('error', { message: 'x', filename: '' }));
    window.dispatchEvent(
      new ErrorEvent('error', { message: 'x', filename: 'chrome-extension://abc/c.js' }),
    );
    expect(t.screen.shown).toBe(false);
    window.dispatchEvent(
      new ErrorEvent('error', { message: 'x', filename: `${HERE()}/assets/i.js` }),
    );
    expect(t.screen.shown).toBe(true);

    dispose();
    document.body.innerHTML = '';
    const u = setup();
    rejection(new DOMException('stop', 'AbortError'));
    rejection(new TypeError('Load failed'));
    rejection('a string');
    rejection(new Error('stackless'));
    rejection(withStack('fetch@user-script:3:10:4'));
    expect(u.screen.shown).toBe(false);
    rejection(ownError('ours'));
    expect(u.screen.shown).toBe(true);
  });

  it('logs what it showed the card for and what it ignored', () => {
    const t = setup();
    const load = new TypeError('Load failed');
    rejection(load);
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/^\[crash\] ignored rejection/), load);
    const ours = ownError('ours');
    rejection(ours);
    expect(t.screen.shown).toBe(true);
    expect(warn).toHaveBeenCalledWith('[crash] showing the card for:', ours);
    const later = ownError('later');
    rejection(later);
    expect(warn).toHaveBeenLastCalledWith(
      expect.stringMatching(/^\[crash\] card already shown/),
      later,
    );
  });

  it('isFatal overrides the choice, and is told the default', () => {
    const asked: [unknown, CrashCheck][] = [];
    const t = setup(true, (reason, info) => {
      asked.push([reason, info]);
      return reason === 'show me';
    });
    const ours = ownError('ours');
    rejection(ours);
    expect(t.screen.shown).toBe(false);
    rejection('show me');
    expect(t.screen.shown).toBe(true);
    expect(asked).toEqual([
      [ours, { kind: 'rejection', byDefault: true }],
      ['show me', { kind: 'rejection', byDefault: false }],
    ]);

    dispose();
    document.body.innerHTML = '';
    const err = new Error('x');
    const u = setup(true, (_r, info) => info.kind === 'error');
    window.dispatchEvent(new ErrorEvent('error', { message: 'x', filename: '', error: err }));
    expect(u.screen.shown).toBe(true);
  });

  it('an isFatal that throws falls back to the default choice', () => {
    const t = setup(true, () => {
      throw new Error('bad hook');
    });
    rejection(new TypeError('Load failed'));
    expect(t.screen.shown).toBe(false);
    rejection(ownError('ours'));
    expect(t.screen.shown).toBe(true);
  });

  it('dispose stops watching the window', () => {
    const t = setup();
    t.screen.dispose();
    window.dispatchEvent(new ErrorEvent('error', { message: 'x', filename: '' }));
    expect(t.screen.shown).toBe(false);
  });
});
