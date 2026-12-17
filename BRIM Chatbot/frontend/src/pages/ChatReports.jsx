import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Button } from '../components/Button';
import { Card } from '../components/Card';
import { StatCard } from '../components/StatCard';
import { EmptyState } from '../components/EmptyState';
import { LoadingState } from '../components/LoadingState';
import { useToast } from '../context/ToastContext';
import { botService } from '../services/botService';
import { analyticsService, rangeParams } from '../services/analyticsService';

const REPLY_TYPE = {
  answer: { label: 'Answered', color: '#047857', bg: '#ecfdf5' },
  unanswered: { label: 'Unanswered', color: '#b91c1c', bg: '#fef2f2' },
  flow: { label: 'Guide step', color: '#475569', bg: '#f1f5f9' },
  no_reply: { label: 'No reply', color: '#b45309', bg: '#fffbeb' },
};

const STATUS_TONES = {
  ACTIVE: { color: '#047857', bg: '#ecfdf5' },
  ENDED: { color: '#4b5563', bg: '#f3f4f6' },
  HANDOFF_REQUESTED: { color: '#b91c1c', bg: '#fef2f2' },
  HANDED_OFF: { color: '#6d28d9', bg: '#f5f3ff' },
};

const isoDate = (value) => {
  if (!value) return '—';
  const date = new Date(/Z$|[+-]\d\d:?\d\d$/.test(value) ? value : `${value}Z`);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
};

const clock = (value) => {
  if (!value) return '';
  const date = new Date(/Z$|[+-]\d\d:?\d\d$/.test(value) ? value : `${value}Z`);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });
};

function rowsToObjects(report) {
  if (!report?.columns) return [];
  return (report.rows || []).map((row) => {
    const item = {};
    report.columns.forEach((column, index) => { item[column] = row[index]; });
    return item;
  });
}

/** Full report for a single chat: every question, its answer, the lead, and the analysis. */
function ChatReportPanel({ report, loading, onClose }) {
  const [exporting, setExporting] = useState('');
  const { showToast } = useToast();

  const download = async (format) => {
    setExporting(format);
    try {
      await analyticsService.downloadChat(report.conversation.id, format);
    } catch {
      showToast?.('Could not export this chat report.');
    } finally {
      setExporting('');
    }
  };

  if (loading) {
    return (
      <Card style={{ marginBottom: '22px' }}>
        <LoadingState message="Loading chat report…" />
      </Card>
    );
  }
  if (!report) return null;

  const { conversation: convo, analysis, lead, turns, notices, meetings } = report;
  const statusTone = STATUS_TONES[convo.status] || STATUS_TONES.ENDED;

  return (
    <Card style={{ marginBottom: '24px', padding: '22px 24px' }} id="chat-report">
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: '16px', flexWrap: 'wrap' }}>
        <div>
          <div className="eyebrow">Chat report #{convo.id}</div>
          <h2 style={{ margin: '6px 0 4px', fontSize: '22px' }}>{convo.bot || 'Assistant'}</h2>
          <div className="muted" style={{ fontSize: '13px' }}>
            {[convo.industry, convo.company, convo.channel ? `${convo.channel} chat` : null].filter(Boolean).join(' · ')}
          </div>
        </div>
        <div style={{ display: 'flex', gap: '8px', alignItems: 'flex-start', flexWrap: 'wrap' }}>
          <Button variant="secondary" loading={exporting === 'csv'} disabled={!!exporting} onClick={() => download('csv')}>CSV</Button>
          <Button variant="secondary" loading={exporting === 'pdf'} disabled={!!exporting} onClick={() => download('pdf')}>PDF</Button>
          <Button variant="secondary" onClick={onClose}>Close</Button>
        </div>
      </div>

      <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginTop: '14px', fontSize: '12px' }}>
        <span style={{ padding: '4px 10px', borderRadius: '999px', background: statusTone.bg, color: statusTone.color, fontWeight: 600 }}>
          {convo.status}
        </span>
        <span style={chip}>Started {isoDate(convo.started_at)}</span>
        <span style={chip}>{convo.messages} messages</span>
        <span style={chip}>{convo.user_messages} from visitor</span>
        {convo.intent ? <span style={chip}>Intent: {convo.intent}</span> : null}
        {convo.duration_seconds != null ? <span style={chip}>{Math.max(1, Math.round(convo.duration_seconds / 60))} min</span> : null}
      </div>

      {/* Analysis */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: '12px', marginTop: '18px' }}>
        <MiniStat label="Questions asked" value={analysis.questions_asked} />
        <MiniStat label="Answered" value={analysis.answered} />
        <MiniStat label="Unanswered" value={analysis.unanswered} tone={analysis.unanswered ? '#b91c1c' : undefined} />
        <MiniStat label="Answer rate" value={`${analysis.answer_rate}%`} />
        <MiniStat label="Avg confidence" value={analysis.avg_confidence ? `${Math.round(analysis.avg_confidence * 100)}%` : '—'} />
        <MiniStat label="Lead captured" value={analysis.lead_captured ? 'Yes' : 'No'} tone={analysis.lead_captured ? '#047857' : undefined} />
      </div>
      <p style={{ margin: '14px 0 0', fontSize: '13.5px', color: '#334155' }}>{analysis.summary}</p>

      {/* Lead */}
      <div style={{ marginTop: '18px', padding: '14px 16px', borderRadius: '12px', background: lead ? '#f0f9ff' : '#fafafa', border: '1px solid var(--line)' }}>
        <div className="eyebrow" style={{ marginBottom: '8px' }}>Lead information</div>
        {lead ? (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '10px 20px', fontSize: '13.5px' }}>
            <Field label="Name" value={lead.name} />
            <Field label="Phone" value={lead.phone} />
            <Field label="Email" value={lead.email} />
            <Field label="Requirement" value={lead.requirements} />
            <Field label="Best time" value={lead.preferred_time} />
            <Field label="Status" value={lead.status} />
            <Field label="Source" value={lead.source} />
          </div>
        ) : (
          <div className="muted" style={{ fontSize: '13px' }}>
            No contact details were captured in this chat.
          </div>
        )}
        {meetings?.length ? (
          <div style={{ marginTop: '10px', fontSize: '13px' }}>
            <b>Meeting:</b> {meetings.map((m) => `${m.mode}${m.preferred_slot ? ` — ${m.preferred_slot}` : ''} (${m.status})`).join('; ')}
          </div>
        ) : null}
      </div>

      {/* Transcript */}
      <div style={{ marginTop: '22px' }}>
        <div className="eyebrow" style={{ marginBottom: '10px' }}>Conversation</div>
        {notices?.length ? (
          <div style={{ marginBottom: '14px' }}>
            {notices.map((notice, index) => (
              <div key={index} style={{ fontSize: '13px', padding: '10px 14px', background: '#f8fafc', border: '1px solid var(--line)', borderRadius: '10px', marginBottom: '8px' }}>
                <span style={{ fontSize: '11px', color: '#64748b', marginRight: '8px' }}>{clock(notice.at)} · {notice.type}</span>
                <span style={{ whiteSpace: 'pre-wrap' }}>{notice.content}</span>
              </div>
            ))}
          </div>
        ) : null}
        {(turns || []).map((turn, index) => {
          const tone = REPLY_TYPE[turn.reply_type] || REPLY_TYPE.flow;
          return (
            <div key={index} style={{ marginBottom: '16px', paddingBottom: '14px', borderBottom: '1px dashed var(--line)' }}>
              <div style={{ display: 'flex', gap: '8px', alignItems: 'baseline', marginBottom: '6px' }}>
                <span style={{ fontSize: '11.5px', color: '#64748b', minWidth: '52px' }}>{clock(turn.asked_at)}</span>
                <span style={{ fontWeight: 600, fontSize: '14px' }}>Visitor</span>
              </div>
              <div style={{ marginLeft: '60px', fontSize: '14px', whiteSpace: 'pre-wrap' }}>{turn.question}</div>

              <div style={{ display: 'flex', gap: '8px', alignItems: 'baseline', marginTop: '10px', marginBottom: '6px' }}>
                <span style={{ fontSize: '11.5px', color: '#64748b', minWidth: '52px' }}>{clock(turn.answered_at)}</span>
                <span style={{ fontWeight: 600, fontSize: '14px' }}>Chatbot</span>
                <span style={{ fontSize: '11px', padding: '2px 8px', borderRadius: '999px', background: tone.bg, color: tone.color, fontWeight: 600 }}>
                  {tone.label}
                </span>
                {turn.confidence ? (
                  <span className="muted" style={{ fontSize: '11.5px' }}>confidence {Math.round(turn.confidence * 100)}%</span>
                ) : null}
              </div>
              <div style={{ marginLeft: '60px', fontSize: '14px', whiteSpace: 'pre-wrap', color: '#0f2233' }}>
                {turn.answer || '—'}
              </div>
              {turn.sources?.length ? (
                <div style={{ marginLeft: '60px', marginTop: '6px', display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                  {turn.sources.map((source, sourceIndex) => (
                    <span key={sourceIndex} style={{ fontSize: '11px', padding: '2px 8px', borderRadius: '999px', background: '#eff6ff', color: '#1d4ed8', border: '1px solid #bfdbfe' }}>
                      {source.source_name}{source.similarity_score ? ` · ${Math.round(source.similarity_score * 100)}%` : ''}
                    </span>
                  ))}
                </div>
              ) : null}
            </div>
          );
        })}
      </div>
    </Card>
  );
}

const MiniStat = ({ label, value, tone }) => (
  <div style={{ padding: '10px 12px', borderRadius: '10px', background: '#f8fafc', border: '1px solid var(--line)' }}>
    <div style={{ fontSize: '11px', letterSpacing: '0.06em', textTransform: 'uppercase', color: '#64748b' }}>{label}</div>
    <div style={{ fontSize: '19px', fontWeight: 700, color: tone || '#0f2233', marginTop: '2px', fontFamily: "'Roboto Slab', serif" }}>{value}</div>
  </div>
);

const Field = ({ label, value }) => (
  <div>
    <div style={{ fontSize: '11px', color: '#64748b', textTransform: 'uppercase', letterSpacing: '0.06em' }}>{label}</div>
    <div style={{ whiteSpace: 'pre-wrap' }}>{value || '—'}</div>
  </div>
);

const chip = {
  padding: '4px 10px', borderRadius: '999px', background: '#f8fafc',
  border: '1px solid var(--line)', color: '#475569',
};

/**
 * Reporting and analysis for every chat across every industry.
 *
 * One page: portfolio totals, industry comparison, what visitors ask, and a full per-chat report
 * with the visitor's questions, the bot's answers, the lead it produced and the analysis.
 */
export const ChatReports = () => {
  const { showToast } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();
  const selectedId = searchParams.get('chat');

  const [days, setDays] = useState(30);
  const [botId, setBotId] = useState('');
  const [bots, setBots] = useState([]);
  const [overview, setOverview] = useState(null);
  const [chats, setChats] = useState([]);
  const [unanswered, setUnanswered] = useState([]);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState('');
  const [report, setReport] = useState(null);
  const [reportLoading, setReportLoading] = useState(false);

  const params = useMemo(() => ({ ...rangeParams(days), ...(botId ? { bot_id: botId } : {}) }), [days, botId]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [overviewData, chatsData, unansweredData] = await Promise.all([
        analyticsService.overview(params),
        analyticsService.report('chats', params),
        analyticsService.report('unanswered', params),
      ]);
      setOverview(overviewData);
      setChats(rowsToObjects(chatsData));
      setUnanswered(rowsToObjects(unansweredData));
    } catch {
      showToast?.('Could not load chat reports.');
    } finally {
      setLoading(false);
    }
  }, [params, showToast]);

  useEffect(() => {
    botService.getBots().then((list) => setBots(list || [])).catch(() => setBots([]));
  }, []);

  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    if (!selectedId) { setReport(null); return; }
    let cancelled = false;
    setReportLoading(true);
    analyticsService.chatReport(selectedId)
      .then((data) => { if (!cancelled) setReport(data); })
      .catch(() => { if (!cancelled) { setReport(null); showToast?.('Could not load that chat report.'); } })
      .finally(() => { if (!cancelled) setReportLoading(false); });
    return () => { cancelled = true; };
  }, [selectedId, showToast]);

  const openChat = (id) => setSearchParams({ chat: String(id) });
  const closeChat = () => setSearchParams({});

  const exportReport = async (kind) => {
    setExporting(kind);
    try {
      await analyticsService.downloadCsv(kind, params);
      showToast?.(`${kind} CSV downloaded.`);
    } catch {
      showToast?.('Export failed.');
    } finally {
      setExporting('');
    }
  };

  const totals = overview?.totals || {};
  const industries = overview?.industries || [];
  const topQuestions = overview?.top_questions || [];

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>Chat Reports &amp; Analysis</h1>
          <p className="muted">
            Performance for every chat across every industry: what visitors asked, how the bot answered,
            which leads were captured.
          </p>
        </div>
        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
          <select value={days} onChange={(event) => setDays(Number(event.target.value))} style={selectStyle} aria-label="Date range">
            <option value={7}>Last 7 days</option>
            <option value={30}>Last 30 days</option>
            <option value={90}>Last 90 days</option>
          </select>
          <select value={botId} onChange={(event) => setBotId(event.target.value)} style={selectStyle} aria-label="Filter by bot">
            <option value="">All bots · all industries</option>
            {bots.map((bot) => (
              <option key={bot.id} value={bot.id}>{bot.name}</option>
            ))}
          </select>
          <Button variant="secondary" onClick={load}>Refresh</Button>
          <Button variant="secondary" disabled={!!exporting} onClick={() => exportReport('chats')}>Chats CSV</Button>
          <Button variant="secondary" disabled={!!exporting} onClick={() => exportReport('queries')}>Queries CSV</Button>
        </div>
      </div>

      <div className="grid metric-grid">
        <StatCard label="Conversations" value={totals.conversations ?? 0} />
        <StatCard label="User queries" value={totals.user_queries ?? 0} />
        <StatCard label="Leads captured" value={totals.leads ?? 0} />
        <StatCard label="Lead conversion" value={overview?.has_data ? `${totals.lead_conversion_rate ?? 0}%` : '—'} />
        <StatCard label="Resolution rate" value={overview?.has_data ? `${totals.resolution_rate ?? 0}%` : '—'} />
        <StatCard label="Avg messages / chat" value={totals.avg_messages_per_conversation ?? 0} />
      </div>

      {selectedId && (
        <div style={{ marginTop: '24px' }}>
          <ChatReportPanel report={report && String(report.conversation?.id) === String(selectedId) ? report : null} loading={reportLoading} onClose={closeChat} />
        </div>
      )}

      {loading ? (
        <Card style={{ padding: '36px', marginTop: '24px' }}><LoadingState message="Building reports…" /></Card>
      ) : !overview?.has_data ? (
        <Card style={{ padding: '40px', marginTop: '24px' }}>
          <EmptyState
            icon="📊"
            title="No chats in this range"
            description="Once visitors talk to any of your bots, every chat is analysed here with its questions, answers and lead."
          />
        </Card>
      ) : (
        <>
          <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: '20px', marginTop: '24px' }}>
            <Card style={{ padding: '20px 22px' }}>
              <h2 style={{ fontSize: '17px', marginBottom: '12px' }}>Performance by industry</h2>
              <div style={{ overflowX: 'auto' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '13px' }}>
                  <thead>
                    <tr style={{ textAlign: 'left', color: '#5f7280', fontSize: '11.5px', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                      <th style={th}>Industry</th>
                      <th style={th}>Bots</th>
                      <th style={th}>Chats</th>
                      <th style={th}>Messages</th>
                      <th style={th}>Leads</th>
                      <th style={th}>Conversion</th>
                    </tr>
                  </thead>
                  <tbody>
                    {industries.map((row) => (
                      <tr key={row.industry} style={{ borderTop: '1px solid #eef2f6' }}>
                        <td style={{ ...td, fontWeight: 600 }}>{row.industry}</td>
                        <td style={td}>{row.bots}</td>
                        <td style={td}>{row.conversations}</td>
                        <td style={td}>{row.messages}</td>
                        <td style={td}>{row.leads}</td>
                        <td style={td}>{row.lead_conversion_rate}%</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>

            <Card style={{ padding: '20px 22px' }}>
              <h2 style={{ fontSize: '17px', marginBottom: '12px' }}>Top user queries</h2>
              {topQuestions.length === 0 ? (
                <p className="muted" style={{ fontSize: '13px' }}>No visitor questions in this range.</p>
              ) : (
                <ol style={{ margin: 0, paddingLeft: '18px', fontSize: '13.5px', lineHeight: 1.8 }}>
                  {topQuestions.slice(0, 8).map((item) => (
                    <li key={item.question}>
                      {item.question}
                      <span className="muted"> · {item.count}×</span>
                    </li>
                  ))}
                </ol>
              )}
              {unanswered.length > 0 && (
                <>
                  <h3 style={{ fontSize: '14px', margin: '16px 0 8px' }}>Unanswered ({unanswered.length})</h3>
                  <ul style={{ margin: 0, paddingLeft: '18px', fontSize: '13px', lineHeight: 1.7, color: '#7f1d1d' }}>
                    {unanswered.slice(0, 5).map((row, index) => (
                      <li key={index}>
                        {row.question}
                        <span className="muted"> — chat #{row.conversation_id} ({row.reason})</span>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </Card>
          </div>

          <Card style={{ padding: 0, overflow: 'hidden', marginTop: '22px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '18px 22px 6px' }}>
              <h2 style={{ fontSize: '17px' }}>Every chat ({chats.length})</h2>
              <span className="muted" style={{ fontSize: '12px' }}>Open a chat for its full report</span>
            </div>
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '13.5px' }}>
                <thead>
                  <tr style={{ background: '#f8fafc', color: '#5f7280', textAlign: 'left' }}>
                    <th style={th}>Chat</th>
                    <th style={th}>Started</th>
                    <th style={th}>Bot · Industry</th>
                    <th style={th}>Messages</th>
                    <th style={th}>Queries</th>
                    <th style={th}>Unanswered</th>
                    <th style={th}>Lead</th>
                    <th style={th}>Status</th>
                    <th style={{ ...th, textAlign: 'right' }} />
                  </tr>
                </thead>
                <tbody>
                  {chats.map((chat) => (
                    <tr key={chat.conversation_id} style={{ borderTop: '1px solid #eef2f6', background: String(chat.conversation_id) === String(selectedId) ? '#f0f9ff' : undefined }}>
                      <td style={{ ...td, fontWeight: 600 }}>#{chat.conversation_id}</td>
                      <td style={td}>{isoDate(chat.started_at)}</td>
                      <td style={td}>
                        <div>{chat.bot}</div>
                        <div className="muted" style={{ fontSize: '11.5px' }}>{chat.industry}</div>
                      </td>
                      <td style={td}>{chat.messages}</td>
                      <td style={td}>{chat.user_queries}</td>
                      <td style={{ ...td, color: chat.unanswered ? '#b91c1c' : '#047857', fontWeight: 600 }}>{chat.unanswered}</td>
                      <td style={td}>
                        {chat.lead_name ? (
                          <>
                            <div>{chat.lead_name}</div>
                            <div className="muted" style={{ fontSize: '11.5px' }}>{chat.lead_phone || chat.lead_email || ''}</div>
                          </>
                        ) : <span className="muted">—</span>}
                      </td>
                      <td style={td}>{chat.status}</td>
                      <td style={{ ...td, textAlign: 'right' }}>
                        <Button variant="secondary" onClick={() => openChat(chat.conversation_id)}>View report</Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        </>
      )}
    </div>
  );
};

const selectStyle = {
  padding: '9px 12px', borderRadius: '10px', border: '1px solid var(--line)',
  background: '#fff', color: '#0f2233', fontSize: '13px',
};
const th = { padding: '11px 14px', fontWeight: 600, whiteSpace: 'nowrap', fontSize: '11.5px', letterSpacing: '0.05em', textTransform: 'uppercase' };
const td = { padding: '12px 14px', color: '#1f2937', verticalAlign: 'top' };

export default ChatReports;
