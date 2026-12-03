import {
  Award,
  BarChart3,
  BookOpenCheck,
  Crown,
  Puzzle,
  Search,
  Settings,
} from 'lucide-react';
import type { AppSettings } from '../../shared/types';

export type AppTab = 'analyze' | 'report' | 'review' | 'puzzles' | 'progression';

interface SidebarProps {
  activeTab: AppTab;
  onSelectTab: (tab: AppTab) => void;
  onOpenSettings: () => void;
  settings: AppSettings | null;
  puzzleTodoCount: number;
  sessionCount: number;
}

export function Sidebar({
  activeTab,
  onSelectTab,
  onOpenSettings,
  settings,
  puzzleTodoCount,
  sessionCount,
}: SidebarProps) {
  const navItems: Array<{
    id: AppTab;
    label: string;
    icon: typeof Search;
    badge?: number;
  }> = [
    { id: 'analyze', label: 'Analyser', icon: Search },
    { id: 'report', label: 'Bilan Coach IA', icon: Award, badge: sessionCount || undefined },
    { id: 'review', label: 'Parties & Échiquier', icon: BookOpenCheck },
    {
      id: 'puzzles',
      label: 'Mes Puzzles',
      icon: Puzzle,
      badge: puzzleTodoCount > 0 ? puzzleTodoCount : undefined,
    },
    { id: 'progression', label: 'Progression', icon: BarChart3 },
  ];

  return (
    <aside className="sidebar">
      <div className="brand-block">
        <div className="brand-mark" aria-hidden="true">
          <Crown size={20} />
        </div>
        <div>
          <div className="brand-title">L'Échiquier Coach</div>
          <div className="brand-caption">Stockfish + Gemini</div>
        </div>
      </div>

      <nav className="nav-list" aria-label="Navigation principale">
        {navItems.map((item) => {
          const Icon = item.icon;
          const isActive = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              id={`nav-${item.id}`}
              className={`nav-item ${isActive ? 'active' : ''}`}
              onClick={() => onSelectTab(item.id)}
            >
              <span className="nav-item-left">
                <Icon size={17} />
                <span>{item.label}</span>
              </span>
              {item.badge !== undefined && <span className="nav-badge">{item.badge}</span>}
            </button>
          );
        })}
      </nav>

      <div className="sidebar-footer">
        <div className="status-line">
          <span className="status-dot ok" />
          <span>{settings?.stockfishEngine.label ?? 'Stockfish prêt'}</span>
        </div>
        <div className="status-line">
          <span className={`status-dot ${settings?.hasGeminiKey ? 'ok' : 'warn'}`} />
          <span>
            {settings?.hasGeminiKey
              ? `Gemini (${settings.geminiModel === 'gemini-2.5-pro' ? 'Pro' : 'Flash'})`
              : 'Clé Gemini manquante'}
          </span>
        </div>
        <button
          type="button"
          id="open-settings-btn"
          className="btn btn-sm"
          style={{ width: '100%', marginTop: 4 }}
          onClick={onOpenSettings}
        >
          <Settings size={15} />
          <span>Réglages</span>
        </button>
      </div>
    </aside>
  );
}
