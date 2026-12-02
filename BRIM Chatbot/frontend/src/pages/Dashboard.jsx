import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { botService } from '../services/botService';
import { projectService } from '../services/projectService';
import { Button } from '../components/Button';
import { StatCard } from '../components/StatCard';
import { BotCard } from '../components/BotCard';
import { LoadingState } from '../components/LoadingState';
import { EmptyState } from '../components/EmptyState';
import { ErrorState } from '../components/ErrorState';

export const Dashboard = () => {
  const { user } = useAuth();
  const navigate = useNavigate();

  const [bots, setBots] = useState([]);
  const [projects, setProjects] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const fetchData = async () => {
    setLoading(true);
    setError(null);
    try {
      const [botsData, projectsData] = await Promise.all([
        botService.getBots(),
        projectService.getProjects(),
      ]);
      setBots(botsData || []);
      setProjects(projectsData || []);
    } catch (err) {
      setError(err.userMessage || 'Failed to load dashboard data.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchData();
  }, []);

  const liveBotsCount = bots.filter((b) => b.status === 'Live').length;

  return (
    <div>
      <section className="hero-band">
        <div>
          <p className="eyebrow">Workspace</p>
          <h1>Assistants that answer like your business.</h1>
          <p>
            Build a chatbot from your website and documents, then share it as a link, an embed or a
            page on your own domain.
          </p>
        </div>
        <div className="hero-actions">
          <Button variant="primary" onClick={() => navigate('/bots/create')}>
            Create a bot
          </Button>
          <Button variant="ghost" onClick={() => navigate('/bots')}>
            View assistants
          </Button>
        </div>
      </section>

      {/* Hairline strip rather than four boxes: quieter, and the numbers read as one set. */}
      <section className="stat-strip">
        <div>
          <p className="k">Total bots</p>
          <p className="v">{bots.length}</p>
          <p className="n">{liveBotsCount > 0 ? `${liveBotsCount} live` : 'None live yet'}</p>
        </div>
        <div>
          <p className="k">Projects</p>
          <p className="v">{projects.length}</p>
          <p className="n">{projects.length > 0 ? 'Configured' : 'None yet'}</p>
        </div>
        <div>
          <p className="k">Live bots</p>
          <p className="v">{liveBotsCount}</p>
          <p className="n">Answering customers now</p>
        </div>
        <div>
          <p className="k">Plan</p>
          <p className="v">Starter</p>
          <p className="n">Free tier</p>
        </div>
      </section>

      <div className="section-head">
        <h2>Your assistants</h2>
        {bots.length > 0 && (
          <a
            className="link"
            href="#"
            onClick={(e) => {
              e.preventDefault();
              navigate('/bots');
            }}
          >
            View all
          </a>
        )}
      </div>

      {loading ? (
        <LoadingState message="Fetching your bots..." />
      ) : error ? (
        <ErrorState message={error} onRetry={fetchData} />
      ) : bots.length === 0 ? (
        <EmptyState
          icon="🤖"
          title="No bots yet"
          description="Create your first chatbot to start assisting customers with your business knowledge."
          actionLabel="+ Create Your First Bot"
          onAction={() => navigate('/bots/create')}
        />
      ) : (
        <div className="grid bots">
          {bots.map((bot) => (
            <BotCard
              key={bot.id}
              bot={bot}
              onClick={() => navigate(`/bots/${bot.id}`)}
            />
          ))}
        </div>
      )}
    </div>
  );
};
