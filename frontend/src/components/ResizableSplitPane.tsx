import React, { useState, useRef, useEffect, useCallback } from 'react';
import './ResizableSplitPane.css';

// Use left and right for side-by-side panes or top and bottom for stacked panes.
interface ResizableSplitPaneProps {
    left?: React.ReactNode;
    right?: React.ReactNode;
    top?: React.ReactNode;
    bottom?: React.ReactNode;
    // Set the initial left width as a percentage of the space shared by both panes.
    defaultLeftWidth?: number;
    // Set the initial top height as a percentage of the space shared by both panes.
    defaultTopHeight?: number;
    direction?: 'horizontal' | 'vertical';
    minSizePercent?: number;
    maxSizePercent?: number;
    // Reserve this many pixels for the left or top pane when both minimums fit.
    minPrimarySizePx?: number;
    // Reserve this many pixels for the right or bottom pane when both minimums fit.
    minSecondarySizePx?: number;
}

// Resize the left or top pane while keeping enough room for the other pane.
const ResizableSplitPane: React.FC<ResizableSplitPaneProps> = ({
    left,
    right,
    top,
    bottom,
    defaultLeftWidth = 50,
    defaultTopHeight = 60,
    direction = 'horizontal',
    minSizePercent = 20,
    maxSizePercent = 80,
    minPrimarySizePx,
    minSecondarySizePx,
}) => {
    // Store a percentage so the split adjusts when its container changes size.
    const [size, setSize] = useState(direction === 'horizontal' ? defaultLeftWidth : defaultTopHeight);
    const [isDragging, setIsDragging] = useState(false);
    const containerRef = useRef<HTMLDivElement>(null);
    // Keep only the latest pointer position because several moves can arrive between frames.
    const pendingPointerRef = useRef<{ clientX: number; clientY: number } | null>(null);
    const dragFrameRef = useRef<number | null>(null);
    const activePointerRef = useRef<number | null>(null);

    // Keep each pane's share between zero and the full available space.
    const clampPercent = useCallback((value: number): number => {
        return Math.min(100, Math.max(0, value));
    }, []);

    // Combine percentage limits and minimum pixel sizes using the available width or height.
    const clampSizeByConstraints = useCallback((rawSize: number, measuredSize?: number): number => {
        const container = containerRef.current;
        if (!container) return clampPercent(rawSize);

        const rect = measuredSize === undefined ? container.getBoundingClientRect() : null;
        // Subtract the 8 px divider before converting minimum sizes to percentages.
        // Keep the divider size in sync with the CSS and the drag calculation.
        const containerSize = measuredSize ?? ((direction === 'horizontal' ? rect!.width : rect!.height) - 8);
        if (containerSize <= 0) return clampPercent(rawSize);

        let minBound = clampPercent(minSizePercent);
        let maxBound = clampPercent(maxSizePercent);
        if (minBound > maxBound) {
            [minBound, maxBound] = [maxBound, minBound];
        }

        if (typeof minPrimarySizePx === 'number' && minPrimarySizePx > 0) {
            minBound = Math.max(minBound, clampPercent((minPrimarySizePx / containerSize) * 100));
        }

        if (typeof minSecondarySizePx === 'number' && minSecondarySizePx > 0) {
            maxBound = Math.min(maxBound, 100 - clampPercent((minSecondarySizePx / containerSize) * 100));
        }

        // If the limits conflict, use their midpoint to keep both panes visible.
        if (minBound > maxBound) {
            return clampPercent((minBound + maxBound) / 2);
        }

        return clampPercent(Math.min(maxBound, Math.max(minBound, rawSize)));
    }, [
        clampPercent,
        direction,
        minSizePercent,
        maxSizePercent,
        minPrimarySizePx,
        minSecondarySizePx,
    ]);

    // Let only one pointer control the divider during a drag.
    const handlePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
        if (event.button !== 0 || activePointerRef.current !== null) return;
        activePointerRef.current = event.pointerId;
        event.preventDefault();
        // Capture the pointer so dragging continues outside the divider.
        event.currentTarget.setPointerCapture(event.pointerId);
        setIsDragging(true);
    };

    // Use the arrow keys along the resize direction to move the divider by two percentage points.
    const handleDividerKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
        const decrease = direction === 'horizontal' ? 'ArrowLeft' : 'ArrowUp';
        const increase = direction === 'horizontal' ? 'ArrowRight' : 'ArrowDown';
        if (event.key !== decrease && event.key !== increase) return;
        event.preventDefault();
        setSize(previous => clampSizeByConstraints(previous + (event.key === increase ? 2 : -2)));
    };

    useEffect(() => {
        if (!isDragging) return;
        const previousCursor = document.body.style.cursor;
        const previousUserSelect = document.body.style.userSelect;
        // Measure from the container's top or left edge to convert the pointer position to a percentage.
        const updateSizeFromPointer = (pointer: { clientX: number; clientY: number }) => {
            const container = containerRef.current;
            if (!container) return;

            const containerRect = container.getBoundingClientRect();
            // Exclude the same 8 px reserved for the divider in CSS.
            const containerSize = (direction === 'horizontal' ? containerRect.width : containerRect.height) - 8;
            if (containerSize <= 0) return;
            let newSize: number;

            if (direction === 'horizontal') {
                newSize = ((pointer.clientX - containerRect.left) / containerSize) * 100;
            } else {
                newSize = ((pointer.clientY - containerRect.top) / containerSize) * 100;
            }

            const nextSize = clampSizeByConstraints(newSize, containerSize);
            setSize((prev) => (Object.is(prev, nextSize) ? prev : nextSize));
        };

        // Cancel any scheduled update before applying the last move or removing the divider.
        const cancelPendingFrame = () => {
            if (dragFrameRef.current !== null) {
                window.cancelAnimationFrame(dragFrameRef.current);
                dragFrameRef.current = null;
            }
        };

        // Apply the last queued pointer position before ending the drag.
        const flushPendingPointer = () => {
            cancelPendingFrame();
            const pointer = pendingPointerRef.current;
            pendingPointerRef.current = null;
            if (pointer) {
                updateSizeFromPointer(pointer);
            }
        };

        // Ignore movements from other fingers while the original pointer controls the drag.
        const handlePointerMove = (e: PointerEvent) => {
            if (e.pointerId !== activePointerRef.current) return;

            pendingPointerRef.current = { clientX: e.clientX, clientY: e.clientY };
            if (dragFrameRef.current !== null) return;

            // Measure and resize once per animation frame while dragging.
            dragFrameRef.current = window.requestAnimationFrame(() => {
                dragFrameRef.current = null;
                const pointer = pendingPointerRef.current;
                pendingPointerRef.current = null;
                if (pointer) {
                    updateSizeFromPointer(pointer);
                }
            });
        };

        // Apply the final position even if the drag ends before the next frame.
        const handlePointerUp = (event: PointerEvent | Event) => {
            if ('pointerId' in event && event.pointerId !== activePointerRef.current) return;
            flushPendingPointer();
            setIsDragging(false);
        };

        document.addEventListener('pointermove', handlePointerMove);
        document.addEventListener('pointerup', handlePointerUp);
        // End the drag if the pointer is canceled or the window loses focus.
        document.addEventListener('pointercancel', handlePointerUp);
        window.addEventListener('blur', handlePointerUp);
        document.body.style.cursor = direction === 'horizontal' ? 'col-resize' : 'row-resize';
        document.body.style.userSelect = 'none';

        return () => {
            document.removeEventListener('pointermove', handlePointerMove);
            document.removeEventListener('pointerup', handlePointerUp);
            document.removeEventListener('pointercancel', handlePointerUp);
            window.removeEventListener('blur', handlePointerUp);
            cancelPendingFrame();
            activePointerRef.current = null;
            pendingPointerRef.current = null;
            document.body.style.cursor = previousCursor;
            document.body.style.userSelect = previousUserSelect;
        };
    }, [isDragging, direction, clampSizeByConstraints]);

    useEffect(() => {
        // Check the limits again whenever the container size or pane settings change.
        const syncSize = () => setSize((prev) => clampSizeByConstraints(prev));
        syncSize();
        const observer = new ResizeObserver(syncSize);
        if (containerRef.current) observer.observe(containerRef.current);
        return () => observer.disconnect();
    }, [clampSizeByConstraints]);

    if (direction === 'vertical') {
        return (
            <div className="resizable-split-pane vertical" ref={containerRef}>
                <div className="split-pane-top" style={{ flex: `${size} 1 0` }}>
                    {top}
                </div>
                <div
                    className={`split-pane-divider horizontal ${isDragging ? 'dragging' : ''}`}
                    onPointerDown={handlePointerDown}
                    onKeyDown={handleDividerKeyDown}
                    role="separator"
                    tabIndex={0}
                    aria-label="Resize panels"
                    aria-valuenow={Math.round(size)}
                    aria-orientation="horizontal"
                >
                    <div className="divider-line"></div>
                </div>
                <div className="split-pane-bottom" style={{ flex: `${100 - size} 1 0` }}>
                    {bottom}
                </div>
            </div>
        );
    }

    return (
        <div className="resizable-split-pane horizontal" ref={containerRef}>
            <div className="split-pane-left" style={{ flex: `${size} 1 0` }}>
                {left}
            </div>
            <div
                className={`split-pane-divider vertical ${isDragging ? 'dragging' : ''}`}
                onPointerDown={handlePointerDown}
                onKeyDown={handleDividerKeyDown}
                role="separator"
                tabIndex={0}
                aria-label="Resize panels"
                aria-valuenow={Math.round(size)}
                aria-orientation="vertical"
            >
                <div className="divider-line"></div>
            </div>
            <div className="split-pane-right" style={{ flex: `${100 - size} 1 0` }}>
                {right}
            </div>
        </div>
    );
};

export default ResizableSplitPane;
