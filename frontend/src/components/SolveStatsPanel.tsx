import { useEffect, useMemo, useState, type FC } from 'react';
import type { SolveRecord } from '../types';

// Use saved records for the rankings and the current start time for the live timer.
interface SolveStatsPanelProps {
    records: SolveRecord[];
    attemptStartedAt: number;
}

// Show elapsed time in minutes and seconds, adding hours for longer attempts.
const formatDuration = (durationMs?: number): string => {
    if (durationMs === undefined) return '—';
    const totalSeconds = Math.max(0, Math.floor(durationMs / 1000));
    const hours = Math.floor(totalSeconds / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const seconds = totalSeconds % 60;

    if (hours > 0) {
        return `${hours}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
    }
    return `${minutes}:${String(seconds).padStart(2, '0')}`;
};

// Show a dash if an older record lacks the browser's request time.
const formatSubmitDuration = (durationMs?: number): string => {
    if (durationMs === undefined) return '—';
    return `${Math.max(1, Math.round(durationMs))}ms`;
};

// Treat missing times as infinity so the chart can skip them when choosing its scale.
const getSubmitDuration = (record: SolveRecord): number => {
    return record.submitDurationMs ?? Number.POSITIVE_INFINITY;
};

// Display valid dates in local time and leave unrecognized timestamps unchanged.
const formatSolvedAt = (value: string): string => {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return value;
    return date.toLocaleString(undefined, {
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
    });
};

// Rank only submissions with a measured browser request time, fastest first.
// Break ties by shorter total attempt time, then earlier solve time.
const rankRecords = (records: SolveRecord[]) => {
    return records.filter(record => record.submitDurationMs !== undefined)
        .sort((a, b) =>
            getSubmitDuration(a) - getSubmitDuration(b) ||
            (a.durationMs ?? Infinity) - (b.durationMs ?? Infinity) ||
            a.solvedAt.localeCompare(b.solvedAt)
        )
        .map((record, index) => ({
            record,
            rank: index + 1,
        }));
};

// Show the current attempt timer and the user's previous accepted submissions.
const SolveStatsPanel: FC<SolveStatsPanelProps> = ({ records, attemptStartedAt }) => {
    const [expanded, setExpanded] = useState(false);
    const [currentElapsedMs, setCurrentElapsedMs] = useState(() => Date.now() - attemptStartedAt);
    const {
        rankedRecords,
        latestRecord,
        bestTotalRecord,
        latestRank,
        maxSubmitDuration,
    } = useMemo(() => {
        // Recalculate the ranking from saved records so it stays in sync with the history.
        const rankedRecords = rankRecords(records);
        const latestRecord = records.length > 0 ? records[records.length - 1] : null;
        let bestTotalRecord: SolveRecord | null = null;
        // Start the scale at one millisecond to avoid dividing by zero.
        let maxSubmitDuration = 1;

        for (const record of records) {
            if (record.durationMs !== undefined && record.durationMs < (bestTotalRecord?.durationMs ?? Infinity)) {
                bestTotalRecord = record;
            }
            const submitDuration = getSubmitDuration(record);
            if (Number.isFinite(submitDuration) && submitDuration > maxSubmitDuration) {
                maxSubmitDuration = submitDuration;
            }
        }

        const latestRank = latestRecord
            ? rankedRecords.find((entry) => entry.record.id === latestRecord.id)?.rank ?? null
            : null;

        return {
            rankedRecords,
            latestRecord,
            bestTotalRecord,
            latestRank,
            maxSubmitDuration,
        };
    }, [records]);

    useEffect(() => {
        if (!expanded) return;
        // Calculate from the start time so the timer catches up when the panel reopens.
        const updateElapsed = () => {
            setCurrentElapsedMs(Date.now() - attemptStartedAt);
        };

        updateElapsed();
        const timer = window.setInterval(updateElapsed, 1000);
        return () => window.clearInterval(timer);
    }, [attemptStartedAt, expanded]);

    return (
        <section className={`solve-stats-panel ${expanded ? 'expanded' : 'collapsed'}`} aria-label="Solve statistics">
            <button
                type="button"
                className="solve-stats-toggle"
                onClick={() => setExpanded((value) => !value)}
                aria-expanded={expanded}
            >
                <span className="solve-stats-toggle-title">Stats</span>
                <span className="solve-stats-toggle-summary">
                    Submit {formatSubmitDuration(latestRecord?.submitDurationMs)} · Rank {latestRank ? `#${latestRank}` : '—'}
                </span>
                <span className="solve-stats-toggle-icon" aria-hidden="true">
                    {expanded ? '−' : '+'}
                </span>
            </button>

            {expanded && (
                <>
                    <div className="solve-stats-summary">
                        <div className="solve-stat-item">
                            <span className="solve-stat-label">Current</span>
                            <strong>{formatDuration(currentElapsedMs)}</strong>
                        </div>
                        <div className="solve-stat-item">
                            <span className="solve-stat-label">Best Total</span>
                            <strong>{formatDuration(bestTotalRecord?.durationMs)}</strong>
                        </div>
                        <div className="solve-stat-item">
                            <span className="solve-stat-label">Latest Submit</span>
                            <strong>{formatSubmitDuration(latestRecord?.submitDurationMs)}</strong>
                        </div>
                        <div className="solve-stat-item">
                            <span className="solve-stat-label">Latest Rank</span>
                            <strong>{latestRank ? `#${latestRank}` : '—'}</strong>
                        </div>
                        <div className="solve-stat-item">
                            <span className="solve-stat-label">Records</span>
                            <strong>{records.length}</strong>
                        </div>
                    </div>

                    {rankedRecords.length > 0 ? (
                        <div className="solve-rank-chart" aria-label="Ranked solve records">
                            {rankedRecords.map(({ record, rank }) => {
                                const isLatest = latestRecord?.id === record.id;
                                const submitDuration = getSubmitDuration(record);
                                // Give even a short, measured duration a visible bar.
                                const width = Math.max(10, Math.round((submitDuration / maxSubmitDuration) * 100));
                                return (
                                    <div
                                        key={record.id}
                                        className={`solve-rank-row ${isLatest ? 'latest' : ''}`}
                                    >
                                        <span className="solve-rank-number">#{rank}</span>
                                        <div className="solve-rank-bar-track">
                                            <div
                                                className="solve-rank-bar"
                                                style={{ width: `${width}%` }}
                                            />
                                        </div>
                                        <span className="solve-rank-duration">
                                            {formatSubmitDuration(record.submitDurationMs)}
                                        </span>
                                        <span className="solve-rank-meta">
                                            total {formatDuration(record.durationMs)} · {record.language === 'python3' ? 'Python3' : 'Java'} · {formatSolvedAt(record.solvedAt)}
                                        </span>
                                    </div>
                                );
                            })}
                        </div>
                    ) : (
                        <div className="solve-stats-empty">
                            {records.length ? 'No browser request timings available for ranking.' : 'Submit an accepted solution to create your first solve record.'}
                        </div>
                    )}
                </>
            )}
        </section>
    );
};

export default SolveStatsPanel;
