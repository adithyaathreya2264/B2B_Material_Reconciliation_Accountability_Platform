"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useRef, useState, type ReactNode } from "react";
import { ArrowUpRight, Boxes, ChevronRight, CircleHelp, ClipboardList, Factory, History, LayoutDashboard, Menu, PanelLeftClose, PanelLeftOpen, Settings2, ShieldCheck, Sparkles, TriangleAlert, X, CalendarClock } from "lucide-react";
const destinations = [
  { path: "/dashboard", label: "Overview", icon: LayoutDashboard },
  { path: "/challans", label: "Challans", icon: ClipboardList },
  { path: "/workshops", label: "Workshops", icon: Factory },
  { path: "/outstanding-materials", label: "Outstanding materials", icon: Boxes },
  { path: "/discrepancies", label: "Discrepancies", icon: TriangleAlert },
  { path: "/deadlines", label: "Deadlines", icon: CalendarClock },
  { path: "/dashboard#activity", label: "Activity", icon: History },
  { path: "/settings/integrations", label: "Claude integration", icon: Sparkles },
  { path: "/settings", label: "Settings", icon: Settings2 },
];
export function Brand() { return <Link href="/dashboard" className="brand" aria-label="Material Accountability overview"><span className="brand-mark"><Boxes size={23} strokeWidth={1.7} aria-hidden="true" /></span><span className="brand-name">Material<span>Accountability</span></span></Link>; }
export function WorkspaceFrame({ children, organization, account }: { children: ReactNode; organization: string; account: ReactNode }) {
  const pathname = usePathname(), [collapsed, setCollapsed] = useState(false), drawer = useRef<HTMLDialogElement>(null);
  const current = destinations.find(d => d.path === "/settings/integrations" ? pathname.startsWith(d.path) : d.path === "/settings" ? pathname === d.path : pathname.startsWith(d.path));
  function navigation(mobile = false) { return <nav className={mobile ? "drawer-navigation" : "desktop-navigation"} aria-label={mobile ? "Mobile navigation" : "Main navigation"}>{destinations.map(({ path, label, icon: Icon }) => <Link href={path} key={path} title={collapsed && !mobile ? label : undefined} aria-label={label} aria-current={current?.path === path ? "page" : undefined} onClick={() => drawer.current?.close()}><Icon size={18} strokeWidth={1.65} aria-hidden="true" /><span>{label}</span>{current?.path === path && <ChevronRight className="nav-chevron" size={14} aria-hidden="true" />}</Link>)}</nav>; }
  return <div className="workspace" data-collapsed={collapsed}><aside className="sidebar"><Brand /><div className="workspace-label">WORKSPACE</div>{navigation()}<div className="sidebar-bottom"><div className="organization-avatar" aria-hidden="true">{organization.slice(0, 1).toUpperCase()}</div><div className="organization-name"><strong>{organization}</strong><small>Manufacturer workspace</small></div></div><button className="collapse-toggle" aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"} aria-expanded={!collapsed} onClick={() => setCollapsed(c => !c)}>{collapsed ? <PanelLeftOpen size={18} /> : <PanelLeftClose size={18} />}<span>Collapse navigation</span></button></aside>
    <div className="workspace-body min-w-0"><header className="topbar"><div className="topbar-context"><button className="mobile-menu-toggle" onClick={() => drawer.current?.showModal()}><Menu size={19} aria-hidden="true" /><span>Workspace menu</span></button><div className="topbar-breadcrumb"><span className="topbar-org">{organization}</span><ChevronRight size={14} aria-hidden="true" /><span>{current?.label ?? "Workspace"}</span></div></div><div className="account-controls"><span className="workspace-security"><ShieldCheck size={15} aria-hidden="true" />Manufacturer workspace</span>{account}</div></header><main id="main" className="workspace-main">{children}</main><footer className="workspace-footer"><span>Material Accountability / Independent records. Clear outcomes.</span><Link href="/settings/integrations">Connection settings <ArrowUpRight size={12} aria-hidden="true" /></Link></footer></div>
    <dialog ref={drawer} className="navigation-drawer" aria-label="Workspace navigation" onKeyDown={e => { if (e.key !== "Tab") return; const elements = [...e.currentTarget.querySelectorAll<HTMLElement>("button, a[href]")], first = elements[0], last = elements.at(-1); if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last?.focus(); } else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first?.focus(); } }}><div className="drawer-head"><span className="eyebrow">YOUR WORKSPACE</span><button autoFocus aria-label="Close navigation" onClick={() => drawer.current?.close()}><X size={20} /></button></div><Brand />{navigation(true)}<p className="drawer-note"><CircleHelp size={16} aria-hidden="true" />Workshop operators use the challan’s shared access link.</p></dialog>
  </div>;
}
