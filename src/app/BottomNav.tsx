import React from 'react';
import { Home, Calendar, User, Timer } from 'lucide-react';
import { View } from '@/shared/types';

interface BottomNavProps {
  currentView: View;
  onChangeView: (view: View) => void;
}

export const BottomNav: React.FC<BottomNavProps> = ({ currentView, onChangeView }) => {
  return (
    <div className="v2-tabbar">
      <nav className="v2-tabbar-nav" aria-label="主导航">
        <NavItem
          icon={Home}
          label="首页"
          isActive={currentView === View.HOME}
          onClick={() => onChangeView(View.HOME)}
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
    className={`v2-tabbar-item ${isActive ? 'is-active' : ''}`}
    aria-label={label}
    aria-current={isActive ? 'page' : undefined}
  >
    <span className="v2-tabbar-icon">
      <Icon className="h-5 w-5" strokeWidth={isActive ? 2.2 : 1.8} />
    </span>
    <span className="v2-tabbar-label">{label}</span>
  </button>
);
