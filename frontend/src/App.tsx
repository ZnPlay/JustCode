import { useEffect } from 'react';
import { problemsApi } from './services/apiClient';
import { BrowserRouter as Router, Routes, Route, Navigate } from 'react-router-dom';
import Activity from './pages/Activity';
import Navbar from './components/Navbar';
import ProblemList from './pages/ProblemList';
import ProblemDetail from './pages/ProblemDetail';
import './index.css';

// Keep navigation and the warning about unsaved drafts active across all pages.
function App() {
    useEffect(() => {
        // Closing or reloading this tab can lose drafts from previously opened problems.
        const warnUnsavedProgress = (event: BeforeUnloadEvent) => {
            if (problemsApi.hasUnsavedProgress()) {
                event.preventDefault();
                event.returnValue = '';
            }
        };
        window.addEventListener('beforeunload', warnUnsavedProgress);
        return () => window.removeEventListener('beforeunload', warnUnsavedProgress);
    }, []);
    return (
        <Router>
            <div className="app">
                <Navbar />
                <Routes>
                    <Route path="/" element={<Navigate to="/problems" replace />} />
                    <Route path="/activity" element={<Activity />} />
                    <Route path="/problems" element={<ProblemList />} />
                    <Route path="/problems/:id" element={<ProblemDetail />} />
                </Routes>
            </div>
        </Router>
    );
}

export default App;
