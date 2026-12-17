import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Button } from '../components/Button';
import { Card } from '../components/Card';
import { StatCard } from '../components/StatCard';
import { EmptyState } from '../components/EmptyState';
import { LoadingState } from '../components/LoadingState';
import { useToast } from '../context/ToastContext';
import { botService } from '../services/botService';
import { leadService } from '../services/leadService';

const STATUSES = ['NEW', 'CONTACTED', 'QUALIFIED', 'CLOSED'];

const STATUS_STYLES = {
  NEW: { color: '#004274', bg: '#eaf2f7' },
  CONTACTED: { color: '#b45309', bg: '#fffbeb' },
  QUALIFIED: { color: '#047857', bg: '#ecfdf5' },
  CLOSED: { color: '#6b7280', bg: '#f3f4f6' },
};

const formatDate = (value) => {
  if (!value) return '—';
  const date = new Date(/Z$/.test(value) || /[+-]\d\d:?\d\d$/.test(value) ? value : `${value}Z`);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
};

/**
 * Every lead the account's bots captured, with the details the team calls from: name, number,
 * email, what they asked for, where it came from and how far it has moved.
 */
export const Leads = () => {
  const { showToast } = useToast();
  const [bots, setBots] = useState([]);
  const [leads, setLeads] = useState([]);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [botId, setBotId] = useState('');
  const [status, setStatus] = useState('');
  const [search, setSearch] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await leadService.list({
        bot_id: botId || undefined,
        status: status || undefined,
        search: search.trim() || undefined,
      });
      setLeads(data.leads || []);
    } catch {
      showToast?.('Could not load leads.');
      setLeads([]);
    } finally {
      setLoading(false);
    }
  }, [botId, status, search, showToast]);

  useEffect(() => {
    botService.getBots().then((list) => setBots(list || [])).catch(() => setBots([]));
  }, []);

  useEffect(() => {
    const timer = setTimeout(load, search ? 250 : 0);
    return () => clearTimeout(timer);
  }, [load, search]);

  const counts = useMemo(() => {
    const map = { NEW: 0, CONTACTED: 0, QUALIFIED: 0, CLOSED: 0 };
    leads.forEach((lead) => {
      const key = (lead.status || 'NEW').toUpperCase();
      map[key] = (map[key] || 0) + 1;
    });
    return map;
  }, [leads]);

  const changeStatus = async (lead, next) => {
    try {
      await leadService.setStatus(lead.id, next);
      setLeads((prev) => prev.map((item) => (item.id === lead.id ? { ...item, status: next } : item)));
      showToast?.(`${lead.name || 'Lead'} marked ${next.toLowerCase()}.`);
    } catch {
      showToast?.('Could not update the lead status.');
    }
  };

  const exportCsv = async () => {
    setExporting(true);
    try {
      await leadService.exportCsv({ bot_id: botId || undefined });
      showToast?.('Leads CSV downloaded.');
    } catch {
      showToast?.('Export failed.');
    } finally {
      setExporting(false);
    }
  };

  const selectStyle = {
    padding: '9px 12px', borderRadius: '10px', border: '1px solid var(--line)',
    background: '#fff', color: 'var(--ink, #0f2233)', fontSize: '13px',
  };

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>Leads</h1>
          <p className="muted">
            Name, number, email and requirement captured by your chatbots — every industry, every bot.
          </p>
        </div>
        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
          <select style={selectStyle} value={botId} onChange={(event) => setBotId(event.target.value)} aria-label="Filter by bot">
            <option value="">All bots</option>
            {bots.map((bot) => (
              <option key={bot.id} value={bot.id}>{bot.name}</option>
            ))}
          </select>
          <select style={selectStyle} value={status} onChange={(event) => setStatus(event.target.value)} aria-label="Filter by status">
            <option value="">All statuses</option>
            {STATUSES.map((item) => (
              <option key={item} value={item}>{item.charAt(0) + item.slice(1).toLowerCase()}</option>
            ))}
          </select>
          <input
            className="search"
            style={{ width: '220px' }}
            placeholder="Search name, phone, email…"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
          <Button variant="secondary" disabled={exporting} onClick={exportCsv}>Export CSV</Button>
        </div>
      </div>

      <div className="grid metric-grid" style={{ marginBottom: '22px' }}>
        <StatCard label="Leads in view" value={leads.length} />
        <StatCard label="New" value={counts.NEW} />
        <StatCard label="Contacted" value={counts.CONTACTED} />
        <StatCard label="Qualified" value={counts.QUALIFIED} />
        <StatCard label="Closed" value={counts.CLOSED} />
      </div>

      {loading ? (
        <Card style={{ padding: '36px' }}><LoadingState message="Loading leads…" /></Card>
      ) : leads.length === 0 ? (
        <Card style={{ padding: '40px' }}>
          <EmptyState
            icon="📇"
            title="No leads yet"
            description="Visitors who share their name, number or email with your chatbot appear here. The bot asks for these details automatically during a conversation."
          />
        </Card>
      ) : (
        <Card style={{ padding: 0, overflow: 'hidden' }}>
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '13.5px' }}>
              <thead>
                <tr style={{ background: '#f8fafc', color: '#5f7280', textAlign: 'left' }}>
                  <th style={th}>Captured</th>
                  <th style={th}>Name</th>
                  <th style={th}>Phone</th>
                  <th style={th}>Email</th>
                  <th style={th}>Requirement</th>
                  <th style={th}>Bot · Industry</th>
                  <th style={th}>Source</th>
                  <th style={th}>Status</th>
                  <th style={{ ...th, textAlign: 'right' }}>Chat</th>
                </tr>
              </thead>
              <tbody>
                {leads.map((lead) => {
                  const tone = STATUS_STYLES[(lead.status || 'NEW').toUpperCase()] || STATUS_STYLES.NEW;
                  return (
                    <tr key={lead.id} style={{ borderTop: '1px solid #eef2f6', verticalAlign: 'top' }}>
                      <td style={td}>{formatDate(lead.created_at)}</td>
                      <td style={{ ...td, fontWeight: 600 }}>{lead.name || '—'}</td>
                      <td style={td}>
                        {lead.phone ? <a href={`tel:${lead.phone}`} style={link}>{lead.phone}</a> : '—'}
                      </td>
                      <td style={td}>
                        {lead.email ? <a href={`mailto:${lead.email}`} style={link}>{lead.email}</a> : '—'}
                      </td>
                      <td style={{ ...td, maxWidth: '260px', whiteSpace: 'pre-wrap' }}>
                        {lead.requirements || '—'}
                      </td>
                      <td style={td}>
                        <div>{lead.bot || '—'}</div>
                        <div className="muted" style={{ fontSize: '11.5px' }}>{lead.industry || ''}</div>
                      </td>
                      <td style={td}>{lead.source || '—'}</td>
                      <td style={td}>
                        <select
                          value={(lead.status || 'NEW').toUpperCase()}
                          onChange={(event) => changeStatus(lead, event.target.value)}
                          aria-label={`Status for ${lead.name || 'lead'}`}
                          style={{
                            padding: '4px 8px', borderRadius: '8px', border: `1px solid ${tone.bg}`,
                            background: tone.bg, color: tone.color, fontWeight: 600, fontSize: '12px',
                          }}
                        >
                          {STATUSES.map((item) => (
                            <option key={item} value={item}>{item.charAt(0) + item.slice(1).toLowerCase()}</option>
                          ))}
                        </select>
                      </td>
                      <td style={{ ...td, textAlign: 'right' }}>
                        {lead.conversation_id ? (
                          <Link to={`/reports?chat=${lead.conversation_id}`} style={link}>
                            View report →
                          </Link>
                        ) : '—'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </div>
  );
};

const th = { padding: '11px 14px', fontWeight: 600, whiteSpace: 'nowrap', fontSize: '12px', letterSpacing: '0.04em', textTransform: 'uppercase' };
const td = { padding: '12px 14px', color: '#1f2937' };
const link = { color: '#004274', textDecoration: 'none', fontWeight: 500 };

export default Leads;
