import { useEffect, useState } from 'react';
import type { AppSettings, SessionDetail, SessionSummary } from '../shared/types';
import { SettingsModal } from './components/SettingsModal';
import { Sidebar, type AppTab } from './components/Sidebar';
import { api } from './utils/api';
import { CoachHomeView } from './views/CoachHomeView';
import { GameReviewView } from './views/GameReviewView';
import { TrainView } from './views/TrainView';

export function App() {
  const [activeTab, setActiveTab] = useState<AppTab>('coach');
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);

  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [activeSession, setActiveSession] = useState<SessionDetail | null>(null);
  const [selectedGameId, setSelectedGameId] = useState<string | null>(null);
  const [selectedPly, setSelectedPly] = useState<number>(0);
  const [puzzleTodoCount, setPuzzleTodoCount] = useState<number>(0);

  const refreshPuzzleCount = async () => {
    try {
      const list = await api.listPuzzles({ status: 'all' });
      setPuzzleTodoCount(
        list.filter((p) => p.status === 'new' || p.status === 'retry').length
      );
    } catch {
      // ignore
    }
  };

  const refreshSessions = async (preferredSessionId?: string) => {
    const list = await api.listSessions();
    setSessions(list);
    const targetId = preferredSessionId ?? activeSession?.id ?? list[0]?.id;
    if (targetId) {
      try {
        const detail = await api.getSession(targetId);
        setActiveSession(detail);
        if (!selectedGameId && detail.games[0]) {
          setSelectedGameId(detail.games[0].id);
        }
      } catch {
        setActiveSession(null);
      }
    } else {
      setActiveSession(null);
    }
  };

  useEffect(() => {
    void api.getSettings().then(setSettings);
    void refreshSessions();
    void refreshPuzzleCount();
  }, []);

  const handleSelectSession = async (sessionId: string) => {
    try {
      const detail = await api.getSession(sessionId);
      setActiveSession(detail);
      setSelectedGameId(detail.games[0]?.id ?? null);
      setSelectedPly(0);
    } catch {
      // Keep UI responsive
    }
  };

  const handleOpenSessionFromTrain = async (sessionId: string) => {
    await handleSelectSession(sessionId);
    setActiveTab('coach');
  };

  const handleAnalysisComplete = async (sessionId: string) => {
    await refreshSessions(sessionId);
    await refreshPuzzleCount();
    try {
      const detail = await api.getSession(sessionId);
      setActiveSession(detail);
      setSelectedGameId(detail.games[0]?.id ?? null);
      setSelectedPly(0);
    } catch {
      // ignore
    }
  };

  const handleStartGuidedReview = () => {
    if (!activeSession) return;
    const firstMoment = activeSession.stats.criticalMoments[0];
    if (firstMoment) {
      setSelectedGameId(firstMoment.gameId);
      setSelectedPly(firstMoment.ply);
    } else if (activeSession.games[0]) {
      setSelectedGameId(activeSession.games[0].id);
      setSelectedPly(0);
    }
    setActiveTab('review');
  };

  const handleJumpToMove = (gameId: string, ply: number) => {
    setSelectedGameId(gameId);
    setSelectedPly(ply);
    setActiveTab('review');
  };

  const handleRegenerateReport = async (sessionId: string) => {
    const updated = await api.regenerateSessionReport(sessionId);
    setActiveSession(updated);
    await refreshSessions(sessionId);
  };

  return (
    <div className="app-shell">
      <Sidebar
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        onOpenSettings={() => setSettingsOpen(true)}
        settings={settings}
        puzzleTodoCount={puzzleTodoCount}
      />

      <main className="main-content">
        {activeTab === 'coach' && (
          <CoachHomeView
            settings={settings}
            sessions={sessions}
            activeSession={activeSession}
            onAnalysisComplete={handleAnalysisComplete}
            onSelectSession={handleSelectSession}
            onStartGuidedReview={handleStartGuidedReview}
            onJumpToMove={handleJumpToMove}
            onOpenSettings={() => setSettingsOpen(true)}
            onRegenerateReport={handleRegenerateReport}
          />
        )}

        {activeTab === 'review' && (
          <GameReviewView
            activeSession={activeSession}
            selectedGameId={selectedGameId}
            selectedPly={selectedPly}
            settings={settings}
            onSelectGame={(gid, p = 0) => {
              setSelectedGameId(gid);
              setSelectedPly(p);
            }}
            onOpenSettings={() => setSettingsOpen(true)}
          />
        )}

        {activeTab === 'train' && (
          <TrainView
            settings={settings}
            onJumpToGameMove={handleJumpToMove}
            onPuzzlesChanged={() => void refreshPuzzleCount()}
            onOpenSession={(sid) => void handleOpenSessionFromTrain(sid)}
            onSessionsChanged={() => void refreshSessions()}
            onOpenSettings={() => setSettingsOpen(true)}
          />
        )}
      </main>

      {settingsOpen && settings && (
        <SettingsModal
          settings={settings}
          onClose={() => setSettingsOpen(false)}
          onSaved={(updated) => setSettings(updated)}
        />
      )}
    </div>
  );
}

export default App;
