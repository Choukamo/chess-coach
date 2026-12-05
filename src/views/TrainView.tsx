import { useState } from 'react';
import type { AppSettings } from '../../shared/types';
import { ProgressionView } from './ProgressionView';
import { PuzzlesView } from './PuzzlesView';

interface TrainViewProps {
  settings: AppSettings | null;
  onJumpToGameMove: (gameId: string, ply: number) => void;
  onPuzzlesChanged: () => void;
  onOpenSession: (sessionId: string) => void;
  onSessionsChanged: () => void;
  onOpenSettings: () => void;
}

export function TrainView({
  settings,
  onJumpToGameMove,
  onPuzzlesChanged,
  onOpenSession,
  onSessionsChanged,
  onOpenSettings,
}: TrainViewProps) {
  const [subTab, setSubTab] = useState<'puzzles' | 'progression'>('puzzles');

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12 }}>
        <div className="segmented-bar">
          <button
            type="button"
            id="subtab-puzzles"
            className={`segmented-btn ${subTab === 'puzzles' ? 'active' : ''}`}
            onClick={() => setSubTab('puzzles')}
          >
            Rejouer mes erreurs
          </button>
          <button
            type="button"
            id="subtab-progression"
            className={`segmented-btn ${subTab === 'progression' ? 'active' : ''}`}
            onClick={() => setSubTab('progression')}
          >
            Ma progression
          </button>
        </div>
      </div>

      {subTab === 'puzzles' ? (
        <PuzzlesView
          settings={settings}
          onJumpToGameMove={onJumpToGameMove}
          onPuzzlesChanged={onPuzzlesChanged}
          onOpenSettings={onOpenSettings}
        />
      ) : (
        <ProgressionView
          onOpenSession={onOpenSession}
          onSessionsChanged={onSessionsChanged}
        />
      )}
    </div>
  );
}
