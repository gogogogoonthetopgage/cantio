import React from 'react';
import {
  AudioLines,
  Compass,
  Gauge,
  Headphones,
  Home,
  Mic,
  Mic2,
  MicOff,
  Music2,
  Radio,
  Settings,
} from 'lucide-react';
import type { AppView, VocalRange } from '../types/models';
import { formatRangeSpan } from './pitchFormat';
import './studio-components.css';

export type AudioInputStatus = 'mic-ready' | 'sim-voice' | 'mic-off' | 'error';

export interface SidebarProps {
  activeView: AppView;
  onSelectView: (view: AppView) => void;
  vocalRange: VocalRange | null;
  audioStatus: AudioInputStatus;
  onToggleAudioInput?: () => void;
  streakDays?: number;
  className?: string;
}

interface NavItemConfig {
  id: string;
  view: AppView;
  label: string;
  shortcut: string;
  icon: React.ComponentType<{ size?: number; strokeWidth?: number }>;
  section: 'overview' | 'training' | 'library';
}

const NAV_ITEMS: NavItemConfig[] = [
  { id: 'nav-home', view: 'home', label: 'Home', shortcut: '⌘1', icon: Home, section: 'overview' },
  { id: 'nav-range', view: 'range', label: 'Range Finder', shortcut: '⌘2', icon: AudioLines, section: 'training' },
  { id: 'nav-studio', view: 'studio', label: 'Pitch Studio', shortcut: '⌘3', icon: Gauge, section: 'training' },
  { id: 'nav-warmups', view: 'warmups', label: 'Warmups & Scales', shortcut: '⌘4', icon: Music2, section: 'training' },
  { id: 'nav-ear', view: 'ear', label: 'Ear Training', shortcut: '⌘5', icon: Headphones, section: 'training' },
  { id: 'nav-singalong', view: 'singalong', label: 'Sing-Along', shortcut: '⌘6', icon: Mic2, section: 'training' },
  { id: 'nav-progress', view: 'progress', label: 'Skill Path', shortcut: '⌘7', icon: Compass, section: 'library' },
  { id: 'nav-settings', view: 'settings', label: 'Settings', shortcut: '⌘8', icon: Settings, section: 'library' },
];

function getAudioStatusMeta(status: AudioInputStatus): {
  label: string;
  dotClass: string;
  actionHint: string;
  icon: React.ComponentType<{ size?: number }>;
} {
  switch (status) {
    case 'mic-ready':
      return {
        label: 'Mic Ready',
        dotClass: 'good',
        actionHint: 'Live',
        icon: Mic,
      };
    case 'sim-voice':
      return {
        label: 'Sim Voice',
        dotClass: 'accent',
        actionHint: 'Demo',
        icon: Radio,
      };
    case 'error':
      return {
        label: 'Mic Error',
        dotClass: 'off',
        actionHint: 'Retry',
        icon: MicOff,
      };
    case 'mic-off':
    default:
      return {
        label: 'Mic Off',
        dotClass: '',
        actionHint: 'Enable',
        icon: MicOff,
      };
  }
}

export const Sidebar: React.FC<SidebarProps> = ({
  activeView,
  onSelectView,
  vocalRange,
  audioStatus,
  onToggleAudioInput,
  streakDays,
  className = '',
}) => {
  const audioMeta = getAudioStatusMeta(audioStatus);
  const AudioIcon = audioMeta.icon;

  const renderGroup = (section: NavItemConfig['section'], title?: string) => {
    const items = NAV_ITEMS.filter((item) => item.section === section);
    return (
      <div className="stack-sm" style={{ gap: 2 }}>
        {title && <div className="sidebar-section-label">{title}</div>}
        {items.map((item) => {
          const Icon = item.icon;
          const isActive = activeView === item.view;
          return (
            <button
              key={item.id}
              id={item.id}
              type="button"
              className={`sidebar-item titlebar-no-drag${isActive ? ' active' : ''}`}
              aria-current={isActive ? 'page' : undefined}
              onClick={() => onSelectView(item.view)}
            >
              <Icon size={16} strokeWidth={isActive ? 2.1 : 1.75} />
              <span className="truncate">{item.label}</span>
              <span className="sidebar-item-shortcut" aria-hidden="true">
                {item.shortcut}
              </span>
            </button>
          );
        })}
      </div>
    );
  };

  return (
    <aside className={`sidebar sidebar-studio mac-inset ${className}`.trim()} aria-label="Primary studio navigation">
      <div className="sidebar-drag-strip titlebar-drag" aria-hidden="true" />

      <div className="sidebar-brand titlebar-no-drag">
        <img
          src="./icon.png"
          alt="Cantio"
          className="sidebar-brand-emblem"
          width={32}
          height={32}
        />
        <div className="sidebar-brand-text">
          <span className="sidebar-brand-name">Cantio</span>
          <span className="sidebar-brand-sub">
            {streakDays && streakDays > 0 ? `${streakDays}-day streak` : 'Vocal Studio'}
          </span>
        </div>
      </div>

      <nav className="sidebar-nav" aria-label="Studio sections">
        {renderGroup('overview')}
        {renderGroup('training', 'Practice')}
        {renderGroup('library', 'Studio')}
      </nav>

      <div className="sidebar-footer titlebar-no-drag">
        <div className="sidebar-footer-card">
          <button
            id="sidebar-range-status"
            type="button"
            className="sidebar-status-row"
            onClick={() => onSelectView('range')}
            title={vocalRange ? 'Recalibrate vocal range' : 'Open Range Finder'}
          >
            <span className="sidebar-status-left">
              <span className={`status-dot ${vocalRange ? 'accent' : ''}`} aria-hidden="true" />
              <span className="sidebar-status-label">
                {vocalRange
                  ? `${vocalRange.voiceType} · ${formatRangeSpan(vocalRange.lowMidi, vocalRange.highMidi)}`
                  : 'Calibrate Range'}
              </span>
            </span>
            {!vocalRange && <span className="sidebar-status-meta text-accent">Start</span>}
          </button>

          <div className="sidebar-status-divider" aria-hidden="true" />

          <button
            id="sidebar-audio-toggle"
            type="button"
            className="sidebar-status-row"
            onClick={onToggleAudioInput}
            disabled={!onToggleAudioInput}
            title="Toggle live audio input"
          >
            <span className="sidebar-status-left">
              <span className={`status-dot ${audioMeta.dotClass}`} aria-hidden="true" />
              <AudioIcon size={13} />
              <span className="sidebar-status-label">{audioMeta.label}</span>
            </span>
            <span className="sidebar-status-meta">{audioMeta.actionHint}</span>
          </button>
        </div>
      </div>
    </aside>
  );
};
