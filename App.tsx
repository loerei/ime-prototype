import React, { useCallback, useLayoutEffect, useRef, useState } from 'react';

const OTP_LENGTH = 6;

interface TraceEntry {
  id: number;
  text: string;
  tone?: 'warn' | 'ok';
}

function useEventTrace() {
  const seqRef = useRef(0);
  const [entries, setEntries] = useState<TraceEntry[]>([]);

  const push = useCallback((text: string, tone?: 'warn' | 'ok') => {
    seqRef.current += 1;
    const id = seqRef.current;
    setEntries((prev) => [{ id, text: `#${id} ${text}`, tone }, ...prev].slice(0, 60));
  }, []);

  const clear = useCallback(() => {
    seqRef.current = 0;
    setEntries([]);
  }, []);

  return { entries, push, clear };
}

function BrokenOtpBoxGroup() {
  const [digits, setDigits] = useState<string[]>(Array(OTP_LENGTH).fill(''));
  const inputRefs = useRef<Array<HTMLInputElement | null>>([]);
  const trace = useEventTrace();

  const handleChange = (index: number, e: React.ChangeEvent<HTMLInputElement>) => {
    const raw = e.target.value;
    const native = e.nativeEvent as InputEvent;
    trace.push(
      `box[${index}] onChange raw=${JSON.stringify(raw)} isComposing=${Boolean(native.isComposing)} inputType=${native.inputType ?? 'n/a'}`,
      native.isComposing ? 'warn' : undefined
    );

    // BUG: Mutates controlled value and forces focus jump immediately inside onChange
    // without guarding compositionStart/isComposing. Focusing the next input mid-composition
    // forces OS IME (TSF) to flush/commit into the old box and leak trailing text into the next box.
    const nextChar = raw.slice(-1);
    const next = [...digits];
    next[index] = nextChar;
    setDigits(next);

    if (nextChar && index < OTP_LENGTH - 1) {
      trace.push(`box[${index}] -> focus(box[${index + 1}]) IMMEDIATELY`, 'warn');
      inputRefs.current[index + 1]?.focus();
    }
  };

  const handleKeyDown = (index: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    trace.push(
      `box[${index}] keyDown key=${JSON.stringify(e.key)} keyCode=${e.keyCode} isComposing=${e.nativeEvent.isComposing}`
    );
    if (e.key === 'Backspace' && !digits[index] && index > 0) {
      inputRefs.current[index - 1]?.focus();
    }
  };

  const reset = () => {
    setDigits(Array(OTP_LENGTH).fill(''));
    trace.clear();
    inputRefs.current[0]?.focus();
  };

  return (
    <section className="panel broken">
      <div className="panel-head">
        <h2 className="panel-title">Broken 6-Box OTP (Naive Focus Jump)</h2>
        <span className="badge broken">Desyncs on IME</span>
      </div>
      <p className="panel-desc">
        Calls <code>setDigits</code> and <code>nextInput.focus()</code> synchronously inside{' '}
        <code>onChange</code> without waiting for <code>compositionend</code>. Try typing{' '}
        <code>1 1 2</code> or Telex/Hiragana with Windows Vietnamese/Japanese IME active.
      </p>
      <div className="otp-row">
        {digits.map((val, idx) => (
          <input
            key={idx}
            ref={(el) => {
              inputRefs.current[idx] = el;
            }}
            className="otp-box"
            type="text"
            inputMode="numeric"
            maxLength={1}
            value={val}
            aria-label={`Broken OTP digit ${idx + 1}`}
            onCompositionStart={(e) => trace.push(`box[${idx}] compositionStart data=${JSON.stringify(e.data)}`, 'warn')}
            onCompositionUpdate={(e) => trace.push(`box[${idx}] compositionUpdate data=${JSON.stringify(e.data)}`, 'warn')}
            onCompositionEnd={(e) => trace.push(`box[${idx}] compositionEnd data=${JSON.stringify(e.data)}`, 'warn')}
            onChange={(e) => handleChange(idx, e)}
            onKeyDown={(e) => handleKeyDown(idx, e)}
          />
        ))}
      </div>
      <div className="state-row">
        <span>
          State: <code className="state-code">{JSON.stringify(digits)}</code>
        </span>
        <button type="button" className="reset-btn" onClick={reset}>
          Reset
        </button>
      </div>
      <div className="trace-log" aria-label="Broken OTP event log">
        {trace.entries.map((entry) => (
          <div key={entry.id} className={`trace-line ${entry.tone ?? ''}`}>
            {entry.text}
          </div>
        ))}
      </div>
    </section>
  );
}

function FixedOtpBoxGroup() {
  const [digits, setDigits] = useState<string[]>(Array(OTP_LENGTH).fill(''));
  const [drafts, setDrafts] = useState<string[]>(Array(OTP_LENGTH).fill(''));
  const inputRefs = useRef<Array<HTMLInputElement | null>>([]);
  const composingIdxRef = useRef<number | null>(null);
  const trace = useEventTrace();

  const commitValue = (index: number, raw: string, source: string) => {
    const chars = Array.from(raw).filter((c) => !/\s/.test(c));
    if (chars.length === 0) {
      const next = [...digits];
      next[index] = '';
      setDigits(next);
      setDrafts(next);
      trace.push(`box[${index}] ${source}: cleared`, 'ok');
      return;
    }

    const next = [...digits];
    let cursor = index;
    for (const ch of chars) {
      if (cursor >= OTP_LENGTH) break;
      next[cursor] = ch;
      cursor += 1;
    }
    setDigits(next);
    setDrafts(next);
    trace.push(`box[${index}] ${source}: committed ${JSON.stringify(chars.join(''))}`, 'ok');

    const focusTarget = Math.min(cursor, OTP_LENGTH - 1);
    if (cursor < OTP_LENGTH || focusTarget !== index) {
      queueMicrotask(() => {
        trace.push(`box[${index}] -> deferred focus(box[${focusTarget}]) after commit`, 'ok');
        inputRefs.current[focusTarget]?.focus();
      });
    }
  };

  const handleChange = (index: number, e: React.ChangeEvent<HTMLInputElement>) => {
    const raw = e.target.value;
    const native = e.nativeEvent as InputEvent;
    const isComposing = composingIdxRef.current === index || Boolean(native.isComposing);

    trace.push(
      `box[${index}] onChange raw=${JSON.stringify(raw)} isComposing=${isComposing} inputType=${native.inputType ?? 'n/a'}`
    );

    if (isComposing) {
      // Keep raw composition text intact without slicing or jumping focus mid-composition.
      const nextDrafts = [...drafts];
      nextDrafts[index] = raw;
      setDrafts(nextDrafts);
      return;
    }

    commitValue(index, raw, 'onChange');
  };

  const handleCompositionStart = (index: number, e: React.CompositionEvent<HTMLInputElement>) => {
    composingIdxRef.current = index;
    trace.push(`box[${index}] compositionStart data=${JSON.stringify(e.data)}`);
  };

  const handleCompositionEnd = (index: number, e: React.CompositionEvent<HTMLInputElement>) => {
    composingIdxRef.current = null;
    const finalText = e.currentTarget.value;
    trace.push(`box[${index}] compositionEnd final=${JSON.stringify(finalText)}`, 'ok');
    // Defer focus shift cleanly after compositionend + trailing input settle.
    commitValue(index, finalText, 'compositionEnd');
  };

  const handleKeyDown = (index: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing || e.keyCode === 229 || composingIdxRef.current === index) {
      trace.push(`box[${index}] keyDown IGNORED while composing (key=${JSON.stringify(e.key)})`);
      return;
    }
    if (e.key === 'Backspace' && !digits[index] && index > 0) {
      e.preventDefault();
      const next = [...digits];
      next[index - 1] = '';
      setDigits(next);
      setDrafts(next);
      inputRefs.current[index - 1]?.focus();
    } else if (e.key === 'ArrowLeft' && index > 0) {
      inputRefs.current[index - 1]?.focus();
    } else if (e.key === 'ArrowRight' && index < OTP_LENGTH - 1) {
      inputRefs.current[index + 1]?.focus();
    }
  };

  const reset = () => {
    composingIdxRef.current = null;
    setDigits(Array(OTP_LENGTH).fill(''));
    setDrafts(Array(OTP_LENGTH).fill(''));
    trace.clear();
    inputRefs.current[0]?.focus();
  };

  return (
    <section className="panel fixed">
      <div className="panel-head">
        <h2 className="panel-title">Fixed 6-Box OTP (Composition-Gated)</h2>
        <span className="badge fixed">IME Safe</span>
      </div>
      <p className="panel-desc">
        Holds raw draft during active composition (no <code>slice</code>, no <code>maxLength=1</code>{' '}
        truncation mid-IME, no <code>.focus()</code> jump) and commits + shifts focus only after{' '}
        <code>compositionend</code>.
      </p>
      <div className="otp-row">
        {drafts.map((val, idx) => (
          <input
            key={idx}
            ref={(el) => {
              inputRefs.current[idx] = el;
            }}
            className="otp-box"
            type="text"
            inputMode="numeric"
            value={val}
            aria-label={`Fixed OTP digit ${idx + 1}`}
            onCompositionStart={(e) => handleCompositionStart(idx, e)}
            onCompositionEnd={(e) => handleCompositionEnd(idx, e)}
            onChange={(e) => handleChange(idx, e)}
            onKeyDown={(e) => handleKeyDown(idx, e)}
          />
        ))}
      </div>
      <div className="state-row">
        <span>
          Committed: <code className="state-code">{JSON.stringify(digits)}</code>
        </span>
        <button type="button" className="reset-btn" onClick={reset}>
          Reset
        </button>
      </div>
      <div className="trace-log" aria-label="Fixed OTP event log">
        {trace.entries.map((entry) => (
          <div key={entry.id} className={`trace-line ${entry.tone ?? ''}`}>
            {entry.text}
          </div>
        ))}
      </div>
    </section>
  );
}

function getCaretOffsetIn(root: HTMLElement): number {
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0) return 0;
  const range = sel.getRangeAt(0);
  const preRange = range.cloneRange();
  preRange.selectNodeContents(root);
  preRange.setEnd(range.endContainer, range.endOffset);
  return preRange.toString().length;
}

function setCaretOffsetIn(root: HTMLElement, offset: number): void {
  const sel = window.getSelection();
  if (!sel) return;
  const textNode = root.firstChild;
  const range = document.createRange();
  if (textNode && textNode.nodeType === Node.TEXT_NODE) {
    const maxLen = textNode.textContent?.length ?? 0;
    range.setStart(textNode, Math.min(Math.max(0, offset), maxLen));
  } else {
    range.selectNodeContents(root);
    range.collapse(false);
  }
  range.collapse(true);
  sel.removeAllRanges();
  sel.addRange(range);
}

function BrokenRichTextEditor() {
  const [modelText, setModelText] = useState('');
  const caretRef = useRef(0);
  const editorRef = useRef<HTMLDivElement | null>(null);
  const trace = useEventTrace();

  // BUG: Model-to-DOM reconciliation rewrites DOM text node and resets Selection
  // on every React state update, even while IME composition is still active!
  // Rewriting textContent + Selection destroys Chromium/TSF's active composition range.
  useLayoutEffect(() => {
    const el = editorRef.current;
    if (!el) return;
    el.textContent = modelText;
    if (document.activeElement === el) {
      setCaretOffsetIn(el, caretRef.current);
    }
    trace.push(`useLayoutEffect REWROTE DOM textContent=${JSON.stringify(modelText)} caret=${caretRef.current}`, 'warn');
  }, [modelText]);

  const handleInput = (e: React.FormEvent<HTMLDivElement>) => {
    const el = e.currentTarget;
    const native = e.nativeEvent as InputEvent;
    const domText = el.textContent ?? '';
    caretRef.current = getCaretOffsetIn(el);
    trace.push(
      `onInput dom=${JSON.stringify(domText)} isComposing=${Boolean(native.isComposing)} type=${native.inputType ?? 'n/a'}`,
      native.isComposing ? 'warn' : undefined
    );
    setModelText(domText);
  };

  const reset = () => {
    caretRef.current = 0;
    setModelText('');
    if (editorRef.current) {
      editorRef.current.textContent = '';
      editorRef.current.focus();
    }
    trace.clear();
  };

  return (
    <section className="panel broken">
      <div className="panel-head">
        <h2 className="panel-title">Broken Rich ContentEditable (Slate/React Sync)</h2>
        <span className="badge broken">Corrupts IME Range</span>
      </div>
      <p className="panel-desc">
        Mirrors model state back into <code>el.textContent</code> and restores{' '}
        <code>window.getSelection()</code> inside <code>useLayoutEffect</code> on every{' '}
        <code>onInput</code> without skipping active composition. Type{' '}
        <code>đây</code> + <code>Space</code> + <code>l</code> with Microsoft Vietnamese IME.
      </p>
      <div
        ref={editorRef}
        className="rich-editor"
        contentEditable
        suppressContentEditableWarning
        role="textbox"
        aria-multiline="true"
        aria-label="Broken contenteditable editor"
        onCompositionStart={(e) => trace.push(`compositionStart data=${JSON.stringify(e.data)}`, 'warn')}
        onCompositionUpdate={(e) => trace.push(`compositionUpdate data=${JSON.stringify(e.data)}`, 'warn')}
        onCompositionEnd={(e) => trace.push(`compositionEnd data=${JSON.stringify(e.data)}`, 'warn')}
        onInput={handleInput}
      />
      <div className="state-row">
        <span>
          Model: <code className="state-code">{JSON.stringify(modelText)}</code>
        </span>
        <button type="button" className="reset-btn" onClick={reset}>
          Reset
        </button>
      </div>
      <div className="trace-log" aria-label="Broken rich editor event log">
        {trace.entries.map((entry) => (
          <div key={entry.id} className={`trace-line ${entry.tone ?? ''}`}>
            {entry.text}
          </div>
        ))}
      </div>
    </section>
  );
}

function FixedRichTextEditor() {
  const [modelText, setModelText] = useState('');
  const isComposingRef = useRef(false);
  const editorRef = useRef<HTMLDivElement | null>(null);
  const trace = useEventTrace();

  // Only reconcile DOM externally when NOT composing AND DOM actually diverges.
  useLayoutEffect(() => {
    const el = editorRef.current;
    if (!el || isComposingRef.current) return;
    if ((el.textContent ?? '') !== modelText) {
      el.textContent = modelText;
      trace.push(`useLayoutEffect synced external reset=${JSON.stringify(modelText)}`, 'ok');
    }
  }, [modelText]);

  const handleInput = (e: React.FormEvent<HTMLDivElement>) => {
    const el = e.currentTarget;
    const native = e.nativeEvent as InputEvent;
    const composing = isComposingRef.current || Boolean(native.isComposing);
    const domText = el.textContent ?? '';
    trace.push(
      `onInput dom=${JSON.stringify(domText)} isComposing=${composing} type=${native.inputType ?? 'n/a'}`
    );
    if (composing) {
      // Never mutate DOM or Selection while OS IME owns the composition node.
      return;
    }
    setModelText(domText);
  };

  const handleCompositionStart = (e: React.CompositionEvent<HTMLDivElement>) => {
    isComposingRef.current = true;
    trace.push(`compositionStart data=${JSON.stringify(e.data)}`);
  };

  const handleCompositionEnd = (e: React.CompositionEvent<HTMLDivElement>) => {
    isComposingRef.current = false;
    const domText = e.currentTarget.textContent ?? '';
    trace.push(`compositionEnd committed=${JSON.stringify(domText)}`, 'ok');
    setModelText(domText);
  };

  const reset = () => {
    isComposingRef.current = false;
    setModelText('');
    if (editorRef.current) {
      editorRef.current.textContent = '';
      editorRef.current.focus();
    }
    trace.clear();
  };

  return (
    <section className="panel fixed">
      <div className="panel-head">
        <h2 className="panel-title">Fixed Rich ContentEditable (Composition-Isolated)</h2>
        <span className="badge fixed">IME Safe</span>
      </div>
      <p className="panel-desc">
        Freezes model reconciliation and refuses to touch DOM text nodes or{' '}
        <code>window.getSelection()</code> while <code>isComposing</code> is true; commits state
        once on <code>compositionEnd</code>.
      </p>
      <div
        ref={editorRef}
        className="rich-editor"
        contentEditable
        suppressContentEditableWarning
        role="textbox"
        aria-multiline="true"
        aria-label="Fixed contenteditable editor"
        onCompositionStart={handleCompositionStart}
        onCompositionEnd={handleCompositionEnd}
        onInput={handleInput}
      />
      <div className="state-row">
        <span>
          Model: <code className="state-code">{JSON.stringify(modelText)}</code>
        </span>
        <button type="button" className="reset-btn" onClick={reset}>
          Reset
        </button>
      </div>
      <div className="trace-log" aria-label="Fixed rich editor event log">
        {trace.entries.map((entry) => (
          <div key={entry.id} className={`trace-line ${entry.tone ?? ''}`}>
            {entry.text}
          </div>
        ))}
      </div>
    </section>
  );
}

export function App() {
  const [tab, setTab] = useState<'otp' | 'rich'>('otp');

  return (
    <main className="proto-shell">
      <header className="proto-header">
        <div>
          <h1>IME Composition Lifecycle Desync Prototype</h1>
          <p>
            Side-by-side real DOM behavior using OS Vietnamese Telex/VNI and Japanese IME (no
            simulated duplication).
          </p>
        </div>
        <div className="proto-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'otp'}
            className={`proto-tab ${tab === 'otp' ? 'active' : ''}`}
            onClick={() => setTab('otp')}
          >
            1. 6-Box OTP Focus Jump
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'rich'}
            className={`proto-tab ${tab === 'rich' ? 'active' : ''}`}
            onClick={() => setTab('rich')}
          >
            2. Discord ContentEditable Sync
          </button>
        </div>
      </header>

      {tab === 'otp' ? (
        <div className="compare-grid">
          <BrokenOtpBoxGroup />
          <FixedOtpBoxGroup />
        </div>
      ) : (
        <div className="compare-grid">
          <BrokenRichTextEditor />
          <FixedRichTextEditor />
        </div>
      )}
    </main>
  );
}
