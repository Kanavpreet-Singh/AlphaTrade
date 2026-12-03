// Re-mounts on every navigation inside the dashboard, so each page fades up.
export default function Template({ children }: { children: React.ReactNode }) {
  return <div className="page-in">{children}</div>;
}
