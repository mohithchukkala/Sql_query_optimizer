import { NavLink, Route, Routes } from 'react-router-dom';
import Dashboard from './pages/Dashboard.jsx';
import DatabaseConnection from './pages/DatabaseConnection.jsx';
import ExecutionPlan from './pages/ExecutionPlan.jsx';
import IndexSimulator from './pages/IndexSimulator.jsx';
import PerformanceComparison from './pages/PerformanceComparison.jsx';
import QueryAnalysis from './pages/QueryAnalysis.jsx';
import QueryEditor from './pages/QueryEditor.jsx';
import QueryHistory from './pages/QueryHistory.jsx';
import Recommendations from './pages/Recommendations.jsx';
import SlowQueries from './pages/SlowQueries.jsx';
import SystemStatus from './pages/SystemStatus.jsx';

// Pages are added to this list as each phase delivers a working feature.
const NAV = [
  { to: '/dashboard', label: 'Dashboard' },
  { to: '/', label: 'System Status' },
  { to: '/connection', label: 'Database Connection' },
  { to: '/editor', label: 'SQL Query Editor' },
  { to: '/analysis', label: 'Query Analysis' },
  { to: '/plan', label: 'Execution Plan' },
  { to: '/recommendations', label: 'Recommendations' },
  { to: '/performance', label: 'Performance Comparison' },
  { to: '/index-simulator', label: 'Index Simulator' },
  { to: '/history', label: 'Query History' },
  { to: '/slow-queries', label: 'Slow Queries' },
];

export default function App() {
  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">QueryLens</div>
        <nav>
          {NAV.map((item) => (
            <NavLink key={item.to} to={item.to} end className={({ isActive }) => `nav-link${isActive ? ' active' : ''}`}>
              {item.label}
            </NavLink>
          ))}
        </nav>
      </aside>
      <main className="content">
        <Routes>
          <Route path="/" element={<SystemStatus />} />
          <Route path="/connection" element={<DatabaseConnection />} />
          <Route path="/editor" element={<QueryEditor />} />
          <Route path="/analysis" element={<QueryAnalysis />} />
          <Route path="/plan" element={<ExecutionPlan />} />
          <Route path="/recommendations" element={<Recommendations />} />
          <Route path="/performance" element={<PerformanceComparison />} />
          <Route path="/index-simulator" element={<IndexSimulator />} />
          <Route path="/dashboard" element={<Dashboard />} />
          <Route path="/history" element={<QueryHistory />} />
          <Route path="/slow-queries" element={<SlowQueries />} />
        </Routes>
      </main>
    </div>
  );
}
