import React from 'react';
import { Home, Calendar, User, Timer } from 'lucide-react';
import { View } from '@/shared/types';

interface BottomNavProps {
  currentView: View;
  onChangeView: (view: View) => void;
}

export const BottomNav: React.FC<BottomNavProps> = ({ currentView, onChangeView }) => {
  return (
    <div className="absolute bottom-0 left-0 right-0 z-50 pointer-events-none w-full">
      <div className="absolute inset-0 bg-eye-bg-primary/90 backdrop-blur-2xl border-t border-[var(--eye-border)] pointer-events-auto h-full pb-safe-bottom" />

      <nav className="relative pointer-events-auto grid grid-cols-4 items-end px-2 pt-2 pb-safe-bottom w-full" aria-label="主导航">
        <NavItem
          icon={Home}
          label="首页"
          isActive={currentView === View.TIMELINE}
          onClick={() => onChangeView(View.TIMELINE)}
        />

        <NavItem
          icon={Calendar}
          label="纪念日"
          isActive={currentView === View.ANNIVERSARY}
          onClick={() => onChangeView(View.ANNIVERSARY)}
        />

        <NavItem
          icon={Timer}
          label="专注"
          isActive={currentView === View.FOCUS}
          onClick={() => onChangeView(View.FOCUS)}
        />

        <NavItem
          icon={User}
          label="我的"
          isActive={currentView === View.PROFILE}
          onClick={() => onChangeView(View.PROFILE)}
        />
      </nav>
    </div>
  );
};

interface NavItemProps {
  icon: React.FC<any>;
  label: string;
  isActive: boolean;
  onClick: () => void;
}

const NavItem: React.FC<NavItemProps> = ({ icon: Icon, label, isActive, onClick }) => (
  <button
    onClick={onClick}
    className="flex flex-col items-center gap-1 group w-full pb-3 pt-1 transition-all duration-200"
    aria-label={label}
    aria-current={isActive ? 'page' : undefined}
  >
    <div className={`relative p-2 rounded-xl transition-all duration-200 ${isActive ? 'bg-primary/10' : ''}`}>
      <Icon
        className={`w-5 h-5 transition-all duration-200 ${isActive ? 'text-primary' : 'text-[var(--eye-text-secondary)] group-hover:text-[var(--eye-text-primary)]'}`}
        strokeWidth={isActive ? 2.2 : 1.8}
      />
    </div>
    <span className={`text-[11px] font-medium transition-colors ${isActive ? 'text-primary' : 'text-[var(--eye-text-secondary)]'}`}>
      {label}
    </span>
  </button>
);

