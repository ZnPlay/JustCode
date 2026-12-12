import { useCallback, useEffect, useRef, useState } from 'react';

// Use the Clipboard API when possible and fall back to copying selected text.
const copyTextToClipboard = async (text: string) => {
    if (navigator.clipboard?.writeText) {
        try {
            await navigator.clipboard.writeText(text);
            return;
        } catch {
        }
    }

    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    // Keep the fallback textarea off screen to avoid visible layout changes while copying.
    textarea.style.position = 'fixed';
    textarea.style.top = '0';
    textarea.style.left = '-9999px';
    const previousFocus = document.activeElement;
    // Place the temporary field inside any open parent dialog so it can receive focus.
    (previousFocus?.closest('dialog[open]') ?? document.body).appendChild(textarea);
    textarea.focus();
    textarea.select();

    try {
        const copied = document.execCommand('copy');
        if (!copied) throw new Error('Copy command failed');
    } finally {
        textarea.remove();
        if (previousFocus instanceof HTMLElement) previousFocus.focus({ preventScroll: true });
    }
};

// Read the text on each click so the button copies the code currently on display.
export function CopyButton({ getText }: { getText: () => string }) {
    const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>('idle');

    const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const mountedRef = useRef(false);
    const requestRef = useRef(0);
    useEffect(() => {
        mountedRef.current = true;
        return () => {
            mountedRef.current = false;
            if (timerRef.current !== null) clearTimeout(timerRef.current);
        };
    }, []);

    // Restart the feedback timer on each click so a previous timer cannot clear the new result.
    const handleCopy = useCallback(async () => {
        const request = ++requestRef.current;
        if (timerRef.current !== null) clearTimeout(timerRef.current);
        let state: 'copied' | 'failed' = 'copied';
        try {
            await copyTextToClipboard(getText());
        } catch {
            state = 'failed';
        }
        // Show feedback only for the latest click while the button is still on screen.
        if (!mountedRef.current || request !== requestRef.current) return;
        setCopyState(state);
        timerRef.current = setTimeout(() => {
            timerRef.current = null;
            setCopyState('idle');
        }, 2000);
    }, [getText]);

    const label = copyState === 'copied' ? 'Copied' : copyState === 'failed' ? 'Failed' : 'Copy';

    return (
        <button
            type="button"
            className={`code-copy-btn ${copyState}`}
            onClick={handleCopy}
            title={copyState === 'copied' ? 'Copied!' : copyState === 'failed' ? 'Copy failed' : 'Copy code'}
            aria-label={copyState === 'copied' ? 'Copied code' : copyState === 'failed' ? 'Copy failed' : 'Copy code'}
        >
            {copyState === 'copied' && (
                <span className="code-copy-icon" aria-hidden="true">✓</span>
            )}
            <span>{label}</span>
        </button>
    );
}
