import { BookOpenCheck, Dumbbell, MessageSquareHeart, Settings } from 'lucide-react';
import type { AppSettings } from '../../shared/types';

export type AppTab = 'coach' | 'review' | 'train';

interface SidebarProps {
  activeTab: AppTab;
  onSelectTab: (tab: AppTab) => void;
  onOpenSettings: () => void;
  settings: AppSettings | null;
  puzzleTodoCount: number;
}

export function Sidebar({
  activeTab,
  onSelectTab,
  onOpenSettings,
  settings,
  puzzleTodoCount,
}: SidebarProps) {
  const navItems: Array<{
    id: AppTab;
    label: string;
    icon: typeof MessageSquareHeart;
    badge?: number;
  }> = [
    { id: 'coach', label: 'Mon Coach', icon: MessageSquareHeart },
    { id: 'review', label: 'Revoir mes erreurs', icon: BookOpenCheck },
    {
      id: 'train',
      label: "S'entraîner",
      icon: Dumbbell,
      badge: puzzleTodoCount > 0 ? puzzleTodoCount : undefined,
    },
  ];

  return (
    <aside className="sidebar">
      <div className="brand-block">
        <img
          src="/logo.png"
          alt="Logo Échiquier Coach"
          className="brand-mark-img"
        />
        <div>
          <div className="brand-title">Échiquier Coach</div>
          <div className="brand-caption">Ton coach Chess.com</div>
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
                <Icon size={18} />
                <span>{item.label}</span>
              </span>
              {item.badge !== undefined && <span className="nav-badge">{item.badge}</span>}
            </button>
          );
        })}
      </nav>

      <div className="sidebar-footer">
        <div className="status-line">
          <span className={`status-dot ${settings?.hasGeminiKey ? 'ok' : 'warn'}`} />
          <span>
            {settings?.hasGeminiKey ? 'Coach IA prêt' : 'Clé Gemini à ajouter'}
          </span>
        </div>
        <button
          type="button"
          id="open-settings-btn"
          className="btn btn-sm"
          style={{ width: '100%', marginTop: 2 }}
          onClick={onOpenSettings}
        >
          <Settings size={15} />
          <span>Réglages</span>
        </button>
      </div>
    </aside>
  );
}
