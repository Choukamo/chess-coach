import { useEffect, useState } from 'react';
import type { AppSettings, SessionDetail, SessionSummary } from '../shared/types';
import { SettingsModal } from './components/SettingsModal';
import { Sidebar, type AppTab } from './components/Sidebar';
import { api } from './utils/api';
import { AnalyzeView } from './views/AnalyzeView';
import { CoachReportView } from './views/CoachReportView';
import { GameReviewView } from './views/GameReviewView';
import { ProgressionView } from './views/ProgressionView';
import { PuzzlesView } from './views/PuzzlesView';

export function App() {
  const [activeTab, setActiveTab] = useState<AppTab>('analyze');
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

  const handleOpenSession = async (sessionId: string) => {
    try {
      const detail = await api.getSession(sessionId);
      setActiveSession(detail);
      setSelectedGameId(detail.games[0]?.id ?? null);
      setSelectedPly(0);
      setActiveTab('report');
    } catch {
      // Keep UI responsive if session fetch fails transiently
    }
  };

  const handleAnalysisComplete = async (sessionId: string) => {
    await refreshSessions(sessionId);
    await refreshPuzzleCount();
  };

  const handleJumpToMove = async (gameId: string, ply: number) => {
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
        sessionCount={sessions.length}
      />

      <main className="main-content">
        {activeTab === 'analyze' && (
          <AnalyzeView
            settings={settings}
            sessions={sessions}
            onAnalysisComplete={(sid) => void handleAnalysisComplete(sid)}
            onOpenSession={(sid) => void handleOpenSession(sid)}
            onOpenSettings={() => setSettingsOpen(true)}
          />
        )}

        {activeTab === 'report' && (
          <CoachReportView
            sessions={sessions}
            activeSession={activeSession}
            settings={settings}
            onSelectSession={(sid) => void handleOpenSession(sid)}
            onSessionUpdated={setActiveSession}
            onJumpToMove={(gid, p) => void handleJumpToMove(gid, p)}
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

        {activeTab === 'puzzles' && (
          <PuzzlesView
            settings={settings}
            onJumpToGameMove={(gid, p) => void handleJumpToMove(gid, p)}
            onPuzzlesChanged={() => void refreshPuzzleCount()}
            onOpenSettings={() => setSettingsOpen(true)}
          />
        )}

        {activeTab === 'progression' && (
          <ProgressionView
            onOpenSession={(sid) => void handleOpenSession(sid)}
            onSessionsChanged={() => void refreshSessions()}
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
