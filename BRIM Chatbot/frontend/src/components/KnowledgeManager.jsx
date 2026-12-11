import React, { useState, useEffect, useRef } from 'react';
import { knowledgeService } from '../services/knowledgeService';
import { botService } from '../services/botService';
import { useToast } from '../context/ToastContext';
import { Button } from './Button';
import { Input } from './Input';
import { Select } from './Select';
import { Card } from './Card';
import { LoadingState } from './LoadingState';
import { EmptyState } from './EmptyState';
import { ErrorState } from './ErrorState';
import { Modal } from './Modal';

export const KnowledgeManager = ({ botId, onSourcesChange }) => {
  const { showToast } = useToast();
  const fileInputRef = useRef(null);

  const [sources, setSources] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [subTab, setSubTab] = useState('files'); // 'files' | 'websites' | 'social' | 'instructions'

  // Action Loading states
  const [uploading, setUploading] = useState(false);
  const [seedingPack, setSeedingPack] = useState(false);
  const [submittingWebsite, setSubmittingWebsite] = useState(false);
  const [refreshingSourceId, setRefreshingSourceId] = useState(null);
  const [submittingSocial, setSubmittingSocial] = useState(false);
  const [submittingInstruction, setSubmittingInstruction] = useState(false);

  // Forms State
  const [websiteForm, setWebsiteForm] = useState({ url: '', name: '', maxPages: 30 });
  const [industryPacks, setIndustryPacks] = useState([]);
  const [industryPackKey, setIndustryPackKey] = useState('real-estate');
  const [botIndustry, setBotIndustry] = useState(null);
  const [socialForm, setSocialForm] = useState({
    url: '',
    platform: 'LinkedIn',
    name: '',
    caption: '',
  });
  const [instructionForm, setInstructionForm] = useState({
    name: 'Primary Business Guidelines',
    instructions: '',
    tone: 'Friendly & professional',
    restrictions: '',
    objectives: '',
  });

  // Preview Modal State
  const [selectedSource, setSelectedSource] = useState(null);

  const fetchSources = async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await knowledgeService.getBotKnowledge(botId);
      setSources(data || []);
      if (onSourcesChange) onSourcesChange(data || []);
    } catch (err) {
      setError(err.userMessage || 'Failed to load knowledge sources.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (botId) {
      fetchSources();
    }
  }, [botId]);

  useEffect(() => {
    let cancelled = false;
    knowledgeService
      .getIndustryPacks()
      .then((packs) => {
        if (cancelled) return;
        setIndustryPacks(packs || []);
        if (packs?.length) setIndustryPackKey(packs[0].key);
      })
      .catch((err) => console.warn('Could not load BRIM industry packs:', err));
    return () => {
      cancelled = true;
    };
  }, []);

  // Default the picker to this bot's own industry, not always Real Estate.
  useEffect(() => {
    if (!botId) return;
    let cancelled = false;
    botService
      .getBot(botId)
      .then((data) => {
        if (!cancelled) setBotIndustry(data?.project?.industry || null);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [botId]);

  useEffect(() => {
    if (!industryPacks.length || !botIndustry) return;
    const match = industryPacks.find((pack) => pack.industry === botIndustry);
    if (match) setIndustryPackKey(match.key);
  }, [industryPacks, botIndustry]);

  // File Upload Handler
  const handleFileUpload = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;

    // Check size (< 25MB)
    if (file.size > 25 * 1024 * 1024) {
      showToast('File size exceeds the 25MB maximum limit.');
      return;
    }

    setUploading(true);
    try {
      await knowledgeService.uploadFile(botId, file);
      showToast(`Uploaded and processed "${file.name}"!`);
      if (fileInputRef.current) fileInputRef.current.value = '';
      await fetchSources();
    } catch (err) {
      showToast(err.userMessage || 'Failed to upload file.');
    } finally {
      setUploading(false);
    }
  };

  // Index the BRIM knowledge pack for one industry
  const handleSeedIndustryPack = async () => {
    const pack = industryPacks.find((item) => item.key === industryPackKey);
    setSeedingPack(true);
    try {
      await knowledgeService.seedIndustryPack(botId, industryPackKey);
      showToast(`Indexed BRIM knowledge: "${pack?.name || industryPackKey}"`);
      await fetchSources();
    } catch (err) {
      showToast(err.userMessage || 'Failed to index the industry pack.');
    } finally {
      setSeedingPack(false);
    }
  };

  // Add Website Handler
  const handleAddWebsite = async (e) => {
    e.preventDefault();
    if (!websiteForm.url.trim()) {
      showToast('Please enter a valid website URL.');
      return;
    }

    setSubmittingWebsite(true);
    try {
      const source = await knowledgeService.addWebsite(botId, websiteForm);
      const meta = source?.metadata_json ? JSON.parse(source.metadata_json) : {};
      const pages = meta.pages_crawled || source?.pages_crawled || null;
      showToast(
        pages
          ? `Crawled ${pages} page${pages === 1 ? '' : 's'} and indexed ${source.chunks_count} chunks!`
          : 'Website fetched and indexed successfully!'
      );
      setWebsiteForm({ url: '', name: '', maxPages: websiteForm.maxPages });
      await fetchSources();
    } catch (err) {
      showToast(err.userMessage || 'Failed to scrape website.');
    } finally {
      setSubmittingWebsite(false);
    }
  };

  // Re-crawl an existing website source. This is the only way an older source picks up pages the
  // original crawl missed, short of deleting and re-adding the URL.
  const handleRefreshSource = async (item) => {
    setRefreshingSourceId(item.id);
    try {
      const source = await knowledgeService.refreshWebsiteSource(item.id, { maxPages: websiteForm.maxPages });
      const pages = source?.pages_crawled;
      showToast(
        source?.processing_status === 'FAILED'
          ? source.error_message || 'Re-crawl failed.'
          : pages
            ? `Re-crawled ${pages} page${pages === 1 ? '' : 's'}, indexed ${source.chunks_count} chunks.`
            : 'Website re-crawled and re-indexed.'
      );
      await fetchSources();
    } catch (err) {
      showToast(err.userMessage || 'Failed to re-crawl this website.');
    } finally {
      setRefreshingSourceId(null);
    }
  };

  // Add Social Link Handler
  const handleAddSocial = async (e) => {
    e.preventDefault();
    if (!socialForm.url.trim()) {
      showToast('Please enter a social profile URL.');
      return;
    }

    setSubmittingSocial(true);
    try {
      const created = await knowledgeService.addSocialLink(botId, socialForm);
      showToast(
        created?.chunks_count > 0
          ? 'Social post indexed and ready to answer questions!'
          : 'Social profile link recorded!'
      );
      setSocialForm({ url: '', platform: 'LinkedIn', name: '', caption: '' });
      await fetchSources();
    } catch (err) {
      showToast(err.userMessage || 'Failed to add social link.');
    } finally {
      setSubmittingSocial(false);
    }
  };

  // Add Instructions Handler
  const handleAddInstruction = async (e) => {
    e.preventDefault();
    if (!instructionForm.instructions.trim()) {
      showToast('Please enter the primary guidance or instructions.');
      return;
    }

    setSubmittingInstruction(true);
    try {
      await knowledgeService.addInstruction(botId, instructionForm);
      showToast('Custom instructions and prompt rules saved!');
      setInstructionForm({
        name: 'Primary Business Guidelines',
        instructions: '',
        tone: 'Friendly & professional',
        restrictions: '',
        objectives: '',
      });
      await fetchSources();
    } catch (err) {
      showToast(err.userMessage || 'Failed to save instructions.');
    } finally {
      setSubmittingInstruction(false);
    }
  };

  // Delete Source Handler
  const handleDeleteSource = async (sourceId, sourceName) => {
    if (!window.confirm(`Are you sure you want to delete "${sourceName}"?`)) return;

    try {
      await knowledgeService.deleteKnowledgeSource(sourceId);
      showToast('Knowledge source removed.');
      await fetchSources();
    } catch (err) {
      showToast(err.userMessage || 'Failed to delete knowledge source.');
    }
  };

  const formatFileSize = (bytes) => {
    if (!bytes) return '';
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  };

  // Filter sources by active tab
  const filesList = sources.filter((s) => s.source_type === 'DOCUMENT' || s.source_type === 'IMAGE');
  const websitesList = sources.filter((s) => s.source_type === 'WEBSITE');
  const socialList = sources.filter((s) => s.source_type === 'SOCIAL_LINK');
  const instructionsList = sources.filter((s) => s.source_type === 'INSTRUCTION');

  return (
    <div>
      {/* Sub-navigation tabs */}
      <div style={{ display: 'flex', gap: '8px', marginBottom: '20px', flexWrap: 'wrap' }}>
        <button
          className={`btn ${subTab === 'files' ? 'primary' : 'secondary'}`}
          onClick={() => setSubTab('files')}
        >
          📄 Files & Documents ({filesList.length})
        </button>
        <button
          className={`btn ${subTab === 'websites' ? 'primary' : 'secondary'}`}
          onClick={() => setSubTab('websites')}
        >
          🌐 Websites ({websitesList.length})
        </button>
        <button
          className={`btn ${subTab === 'social' ? 'primary' : 'secondary'}`}
          onClick={() => setSubTab('social')}
        >
          🔗 Social Profiles ({socialList.length})
        </button>
        <button
          className={`btn ${subTab === 'instructions' ? 'primary' : 'secondary'}`}
          onClick={() => setSubTab('instructions')}
        >
          ✦ Custom Instructions ({instructionsList.length})
        </button>
      </div>

      {loading ? (
        <LoadingState message="Loading knowledge base..." />
      ) : error ? (
        <ErrorState message={error} onRetry={fetchSources} />
      ) : (
        <div>
          {/* FILES & DOCUMENTS SECTION */}
          {subTab === 'files' && (
            <div>
              {/* Quick Demo Knowledge Guides Seeding Banner */}
              <div
                style={{
                  background: '#f0fdf4',
                  border: '1px solid #bbf7d0',
                  borderRadius: '10px',
                  padding: '14px 18px',
                  marginBottom: '18px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  flexWrap: 'wrap',
                  gap: '12px',
                }}
              >
                <div style={{ flex: '1 1 320px' }}>
                  <b style={{ fontSize: '14px', color: '#166534', display: 'block' }}>
                    ⚡ BRIM industry knowledge packs
                  </b>
                  <span style={{ fontSize: '12px', color: '#15803d' }}>
                    The content of brim.co.in/industry for the selected industry, indexed straight into this
                    bot's vector store.
                  </span>
                </div>
                <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
                  <select
                    value={industryPackKey}
                    onChange={(e) => setIndustryPackKey(e.target.value)}
                    style={{
                      padding: '8px 10px',
                      borderRadius: '8px',
                      border: '1px solid #bbf7d0',
                      fontSize: '13px',
                      background: '#fff',
                      minWidth: '240px',
                    }}
                  >
                    {industryPacks.map((pack) => (
                      <option key={pack.key} value={pack.key}>
                        {pack.industry}
                      </option>
                    ))}
                  </select>
                  <Button
                    variant="secondary"
                    disabled={seedingPack || industryPacks.length === 0}
                    onClick={handleSeedIndustryPack}
                  >
                    {seedingPack ? 'Indexing…' : 'Index pack'}
                  </Button>
                </div>
              </div>

              <div className="grid" style={{ gridTemplateColumns: '1.2fr 0.8fr' }}>
              <Card>
                <div className="page-head" style={{ marginBottom: '16px' }}>
                  <div>
                    <h3 style={{ margin: 0 }}>Documents & Images</h3>
                    <p className="muted" style={{ fontSize: '13px' }}>
                      Upload PDFs, Word documents, text files, or property/product images.
                    </p>
                  </div>
                </div>

                {filesList.length === 0 ? (
                  <EmptyState
                    icon="📄"
                    title="No files uploaded yet"
                    description="Upload business catalogs, brochures, FAQs, or rate cards."
                  />
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                    {filesList.map((item) => (
                      <div
                        key={item.id}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          padding: '14px',
                          border: '1px solid var(--line)',
                          borderRadius: '10px',
                          background: '#fff',
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                          <div
                            style={{
                              width: '38px',
                              height: '38px',
                              borderRadius: '8px',
                              background: item.source_type === 'IMAGE' ? '#e0f7fa' : 'var(--soft)',
                              color: 'var(--brand)',
                              display: 'grid',
                              placeItems: 'center',
                              fontSize: '16px',
                            }}
                          >
                            {item.source_type === 'IMAGE' ? '🖼' : '📄'}
                          </div>
                          <div>
                            <b style={{ fontSize: '14px', display: 'block' }}>{item.name}</b>
                            <span className="muted" style={{ fontSize: '12px' }}>
                              {formatFileSize(item.file_size)} · {item.chunks_count} chunks extracted
                              {item.processing_status === 'COMPLETED' ? ' · ✓ Ready' : ''}
                            </span>
                            {item.processing_status === 'FAILED' && item.error_message && (
                              <span
                                style={{
                                  fontSize: '11.5px',
                                  color: '#b91c1c',
                                  display: 'block',
                                  marginTop: '4px',
                                  maxWidth: '420px',
                                  lineHeight: '1.45',
                                }}
                              >
                                ⚠ {item.error_message}
                              </span>
                            )}
                          </div>
                        </div>

                        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                          <span
                            className={`status ${
                              item.processing_status === 'COMPLETED'
                                ? ''
                                : item.processing_status === 'FAILED'
                                ? 'status-failed'
                                : 'draft'
                            }`}
                            style={
                              item.processing_status === 'FAILED'
                                ? { background: '#fee2e2', color: '#b91c1c' }
                                : {}
                            }
                          >
                            <span className="dot"></span>
                            {item.processing_status}
                          </span>

                          <button
                            className="btn secondary"
                            style={{ padding: '6px 10px', fontSize: '12px' }}
                            onClick={() => setSelectedSource(item)}
                          >
                            Inspect
                          </button>

                          <button
                            className="btn danger-btn"
                            style={{ padding: '6px 10px', fontSize: '12px' }}
                            onClick={() => handleDeleteSource(item.id, item.name)}
                          >
                            ✕
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </Card>

              {/* Upload Dropzone Card */}
              <Card>
                <h3 style={{ marginBottom: '6px' }}>Upload New File</h3>
                <p className="muted" style={{ fontSize: '13px', marginBottom: '18px' }}>
                  Supported formats:{' '}
                  <b>.PDF, .DOC, .DOCX, .TXT, .DXF, .DWG, .PNG, .JPG, .WEBP</b> (Max 25MB).
                  Scanned and image-only PDFs, plan drawings and AutoCAD files are read
                  automatically.
                </p>

                <div
                  style={{
                    border: '2px dashed var(--line)',
                    borderRadius: '12px',
                    padding: '36px 20px',
                    textAlign: 'center',
                    background: '#fafbff',
                    cursor: 'pointer',
                  }}
                  onClick={() => fileInputRef.current?.click()}
                >
                  <input
                    type="file"
                    ref={fileInputRef}
                    style={{ display: 'none' }}
                    accept=".pdf,.doc,.docx,.txt,.dxf,.dwg,.png,.jpg,.jpeg,.webp"
                    onClick={(e) => e.stopPropagation()}
                    onChange={handleFileUpload}
                  />
                  <div style={{ fontSize: '32px', marginBottom: '8px' }}>📁</div>
                  <b style={{ fontSize: '14px', color: 'var(--brand)' }}>Click to browse file</b>
                  <p className="muted" style={{ fontSize: '12px', marginTop: '4px' }}>
                    Files are parsed, validated, and chunked automatically.
                  </p>
                </div>

                <div style={{ marginTop: '18px' }}>
                  <Button
                    variant="primary"
                    full
                    loading={uploading}
                    onClick={() => fileInputRef.current?.click()}
                  >
                    Select File to Upload
                  </Button>
                </div>
              </Card>
            </div>
          </div>
        )}

          {/* WEBSITES SECTION */}
          {subTab === 'websites' && (
            <div className="grid" style={{ gridTemplateColumns: '1.2fr 0.8fr' }}>
              <Card>
                <div className="page-head" style={{ marginBottom: '16px' }}>
                  <div>
                    <h3 style={{ margin: 0 }}>Indexed Websites</h3>
                    <p className="muted" style={{ fontSize: '13px' }}>
                      Webpages crawled and extracted for chatbot knowledge.
                    </p>
                  </div>
                </div>

                {websitesList.length === 0 ? (
                  <EmptyState
                    icon="🌐"
                    title="No websites linked yet"
                    description="Enter your public website or documentation URL to index text."
                  />
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                    {websitesList.map((item) => (
                      <div
                        key={item.id}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          padding: '14px',
                          border: '1px solid var(--line)',
                          borderRadius: '10px',
                          background: '#fff',
                        }}
                      >
                        <div>
                          <b style={{ fontSize: '14px', display: 'block' }}>{item.name}</b>
                          <a
                            href={item.source_url}
                            target="_blank"
                            rel="noreferrer"
                            className="muted"
                            style={{ fontSize: '12px', textDecoration: 'underline' }}
                          >
                            {item.source_url}
                          </a>
                          <span className="muted" style={{ fontSize: '12px', display: 'block', marginTop: '2px' }}>
                            {item.chunks_count} text chunks extracted
                            {(() => {
                              try {
                                const pages = JSON.parse(item.metadata_json || '{}').pages_crawled;
                                return pages ? ` · ${pages} page${pages === 1 ? '' : 's'} crawled` : '';
                              } catch {
                                return '';
                              }
                            })()}
                          </span>
                          {item.processing_status === 'FAILED' && item.error_message && (
                            <span style={{ fontSize: '11.5px', color: '#b91c1c', display: 'block', marginTop: '4px' }}>
                              ⚠ {item.error_message}
                            </span>
                          )}
                        </div>

                        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                          <span className="status">
                            <span className="dot"></span>
                            {item.processing_status}
                          </span>
                          {item.source_type === 'WEBSITE' && (
                            <button
                              className="btn secondary"
                              style={{ padding: '6px 10px', fontSize: '12px' }}
                              disabled={refreshingSourceId === item.id}
                              onClick={() => handleRefreshSource(item)}
                            >
                              {refreshingSourceId === item.id ? 'Re-crawling…' : 'Re-crawl'}
                            </button>
                          )}
                          <button
                            className="btn secondary"
                            style={{ padding: '6px 10px', fontSize: '12px' }}
                            onClick={() => setSelectedSource(item)}
                          >
                            Inspect
                          </button>
                          <button
                            className="btn danger-btn"
                            style={{ padding: '6px 10px', fontSize: '12px' }}
                            onClick={() => handleDeleteSource(item.id, item.name)}
                          >
                            ✕
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </Card>

              {/* Add Website Form */}
              <Card>
                <h3 style={{ marginBottom: '6px' }}>Add Website URL</h3>
                <p className="muted" style={{ fontSize: '13px', marginBottom: '18px' }}>
                  The crawler strips navigation and popups, then extracts clean business text from each page.
                </p>

                <form onSubmit={handleAddWebsite}>
                  <Input
                    label="Page or Site URL"
                    required
                    placeholder="https://brim.co.in/industry/real-estate/"
                    value={websiteForm.url}
                    onChange={(e) => setWebsiteForm({ ...websiteForm, url: e.target.value })}
                  />

                  <Input
                    label="Custom Label / Name (Optional)"
                    placeholder="e.g. About Us Page"
                    value={websiteForm.name}
                    onChange={(e) => setWebsiteForm({ ...websiteForm, name: e.target.value })}
                  />

                  <div className="field">
                    <label>Pages to crawl</label>
                    <input
                      type="number"
                      min="1"
                      max="12"
                      value={websiteForm.maxPages}
                      onChange={(e) =>
                        setWebsiteForm({
                          ...websiteForm,
                          maxPages: Math.max(1, Math.min(40, Number(e.target.value) || 1)),
                        })
                      }
                    />
                    <span className="muted" style={{ fontSize: '12px' }}>
                      Set 1 to index only this page. Higher values follow same-site links found on it (max 12).
                    </span>
                  </div>

                  <div style={{ marginTop: '16px' }}>
                    <Button type="submit" variant="primary" full loading={submittingWebsite}>
                      Fetch & Ingest Website
                    </Button>
                  </div>
                </form>
              </Card>
            </div>
          )}

          {/* SOCIAL LINKS SECTION */}
          {subTab === 'social' && (
            <div className="grid" style={{ gridTemplateColumns: '1.2fr 0.8fr' }}>
              <Card>
                <div className="page-head" style={{ marginBottom: '16px' }}>
                  <div>
                    <h3 style={{ margin: 0 }}>Social Media Profiles</h3>
                    <p className="muted" style={{ fontSize: '13px' }}>
                      Company social channels configured for audience engagement and future automated posts sync.
                    </p>
                  </div>
                </div>

                {socialList.length === 0 ? (
                  <EmptyState
                    icon="🔗"
                    title="No social links configured"
                    description="Link your LinkedIn, X (Twitter), Instagram, YouTube, or GitHub profiles."
                  />
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                    {socialList.map((item) => (
                      <div
                        key={item.id}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          padding: '14px',
                          border: '1px solid var(--line)',
                          borderRadius: '10px',
                          background: '#fff',
                        }}
                      >
                        <div style={{ minWidth: 0 }}>
                          <b style={{ fontSize: '14px', display: 'block' }}>{item.name}</b>
                          <a
                            href={item.source_url}
                            target="_blank"
                            rel="noreferrer"
                            className="muted"
                            style={{ fontSize: '12px' }}
                          >
                            {item.source_url}
                          </a>
                          {item.extracted_text && (
                            <p
                              className="muted"
                              style={{
                                fontSize: '12px',
                                margin: '6px 0 0',
                                display: '-webkit-box',
                                WebkitLineClamp: 2,
                                WebkitBoxOrient: 'vertical',
                                overflow: 'hidden',
                              }}
                            >
                              {item.extracted_text}
                            </p>
                          )}
                        </div>

                        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                          <span className="status">
                            <span className="dot"></span>
                            {item.processing_status === 'COMPLETED'
                              ? `Indexed · ${item.chunks_count || 0} chunk${
                                  item.chunks_count === 1 ? '' : 's'
                                }`
                              : item.processing_status || 'Tracked'}
                          </span>
                          <button
                            className="btn danger-btn"
                            style={{ padding: '6px 10px', fontSize: '12px' }}
                            onClick={() => handleDeleteSource(item.id, item.name)}
                          >
                            ✕
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </Card>

              {/* Add Social Link Form */}
              <Card>
                <h3 style={{ marginBottom: '6px' }}>Link Social Profile</h3>
                <p className="muted" style={{ fontSize: '13px', marginBottom: '18px' }}>
                  Store and link verified company social profiles.
                </p>

                <form onSubmit={handleAddSocial}>
                  <Select
                    label="Platform"
                    options={['LinkedIn', 'X (Twitter)', 'Instagram', 'Facebook', 'YouTube', 'GitHub', 'Other']}
                    value={socialForm.platform}
                    onChange={(e) => setSocialForm({ ...socialForm, platform: e.target.value })}
                  />

                  <Input
                    label="Profile URL"
                    required
                    placeholder="https://linkedin.com/company/yourbusiness"
                    value={socialForm.url}
                    onChange={(e) => setSocialForm({ ...socialForm, url: e.target.value })}
                  />

                  <Input
                    label="Display Label (Optional)"
                    placeholder="e.g. Official LinkedIn"
                    value={socialForm.name}
                    onChange={(e) => setSocialForm({ ...socialForm, name: e.target.value })}
                  />

                  <div className="field">
                    <label>Caption / Post Text (Recommended)</label>
                    <textarea
                      rows="4"
                      placeholder={
                        'Paste captions from their posts — one or more. Separate each post with a ' +
                        'line of --- so they are stored as separate posts:\n\n' +
                        'Our new 3 BHK at Skyline is open for visits. #Prycoons #Bopal\n' +
                        '---\n' +
                        'Monsoon offer: book before 30 November. #Prycoons #Offer'
                      }
                      value={socialForm.caption}
                      onChange={(e) => setSocialForm({ ...socialForm, caption: e.target.value })}
                    />
                    <span className="muted" style={{ fontSize: '12px' }}>
                      Each post is stored separately with its own hashtags. Instagram, Facebook
                      and TikTok block automated caption reads, so pasted captions are what let
                      the assistant quote posts, list hashtags and summarise what they post
                      about. With a Meta access token configured, recent posts are fetched
                      automatically instead.
                    </span>
                  </div>

                  <div style={{ marginTop: '16px' }}>
                    <Button type="submit" variant="primary" full loading={submittingSocial}>
                      Save Social Profile
                    </Button>
                  </div>
                </form>
              </Card>
            </div>
          )}

          {/* CUSTOM INSTRUCTIONS SECTION */}
          {subTab === 'instructions' && (
            <div className="grid" style={{ gridTemplateColumns: '1.2fr 0.8fr' }}>
              <Card>
                <div className="page-head" style={{ marginBottom: '16px' }}>
                  <div>
                    <h3 style={{ margin: 0 }}>Custom Prompt Guidelines</h3>
                    <p className="muted" style={{ fontSize: '13px' }}>
                      Explicit business instructions, tone rules, objectives, and restrictions.
                    </p>
                  </div>
                </div>

                {instructionsList.length === 0 ? (
                  <EmptyState
                    icon="✦"
                    title="No custom instructions added"
                    description="Define core business rules, answers to common scenarios, and boundaries."
                  />
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
                    {instructionsList.map((item) => (
                      <div
                        key={item.id}
                        style={{
                          padding: '16px',
                          border: '1px solid var(--line)',
                          borderRadius: '12px',
                          background: '#fff',
                        }}
                      >
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                          <b style={{ fontSize: '15px' }}>{item.name}</b>
                          <div style={{ display: 'flex', gap: '8px' }}>
                            <button
                              className="btn secondary"
                              style={{ padding: '4px 8px', fontSize: '12px' }}
                              onClick={() => setSelectedSource(item)}
                            >
                              View Full Rules
                            </button>
                            <button
                              className="btn danger-btn"
                              style={{ padding: '4px 8px', fontSize: '12px' }}
                              onClick={() => handleDeleteSource(item.id, item.name)}
                            >
                              ✕
                            </button>
                          </div>
                        </div>

                        <div
                          style={{
                            background: '#fafbff',
                            padding: '12px',
                            borderRadius: '8px',
                            fontSize: '13px',
                            color: '#444957',
                            whiteSpace: 'pre-wrap',
                            maxHeight: '120px',
                            overflowY: 'auto',
                          }}
                        >
                          {item.extracted_text}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </Card>

              {/* Add Instruction Form */}
              <Card>
                <h3 style={{ marginBottom: '6px' }}>Configure Guidelines</h3>
                <p className="muted" style={{ fontSize: '13px', marginBottom: '18px' }}>
                  Inject high-priority business guidance into your bot's knowledge layer.
                </p>

                <form onSubmit={handleAddInstruction}>
                  <Input
                    label="Instruction Title"
                    required
                    value={instructionForm.name}
                    onChange={(e) => setInstructionForm({ ...instructionForm, name: e.target.value })}
                  />

                  <div className="field">
                    <label>Core Instructions & Guidance *</label>
                    <textarea
                      rows="3"
                      required
                      placeholder="e.g. Always ask for customer's preferred budget before recommending properties..."
                      value={instructionForm.instructions}
                      onChange={(e) => setInstructionForm({ ...instructionForm, instructions: e.target.value })}
                    />
                  </div>

                  <Select
                    label="Response Tone"
                    options={['Friendly & professional', 'Formal & authoritative', 'Casual & helpful', 'Concise & direct']}
                    value={instructionForm.tone}
                    onChange={(e) => setInstructionForm({ ...instructionForm, tone: e.target.value })}
                  />

                  <div className="field">
                    <label>Restrictions & Boundaries (Optional)</label>
                    <textarea
                      rows="2"
                      placeholder="e.g. Do not quote unauthorized discounts or share internal employee phone numbers."
                      value={instructionForm.restrictions}
                      onChange={(e) => setInstructionForm({ ...instructionForm, restrictions: e.target.value })}
                    />
                  </div>

                  <div className="field">
                    <label>Conversation Objectives (Optional)</label>
                    <input
                      placeholder="e.g. Collect lead email and phone number for site visit"
                      value={instructionForm.objectives}
                      onChange={(e) => setInstructionForm({ ...instructionForm, objectives: e.target.value })}
                    />
                  </div>

                  <div style={{ marginTop: '16px' }}>
                    <Button type="submit" variant="primary" full loading={submittingInstruction}>
                      Save Custom Instruction
                    </Button>
                  </div>
                </form>
              </Card>
            </div>
          )}
        </div>
      )}

      {/* Inspect Knowledge Modal */}
      <Modal
        isOpen={!!selectedSource}
        onClose={() => setSelectedSource(null)}
        title={selectedSource?.name || 'Knowledge Source Details'}
        maxWidth="640px"
      >
        {selectedSource && (
          <div>
            <div style={{ display: 'grid', gap: '8px', fontSize: '13.5px', marginBottom: '18px' }}>
              <p>
                <b>Type:</b> {selectedSource.source_type}
              </p>
              <p>
                <b>Status:</b>{' '}
                <span className="status">
                  <span className="dot"></span>
                  {selectedSource.processing_status}
                </span>
              </p>
              <p>
                <b>Chunks Generated:</b> {selectedSource.chunks_count}
              </p>
              {selectedSource.error_message && (
                <p style={{ color: '#b91c1c' }}>
                  <b>Error:</b> {selectedSource.error_message}
                </p>
              )}
              {selectedSource.file_size && (
                <p>
                  <b>File Size:</b> {formatFileSize(selectedSource.file_size)}
                </p>
              )}
              {selectedSource.source_url && (
                <p>
                  <b>Source URL:</b>{' '}
                  <a href={selectedSource.source_url} target="_blank" rel="noreferrer">
                    {selectedSource.source_url}
                  </a>
                </p>
              )}
            </div>

            <h4 style={{ fontSize: '14px', marginBottom: '6px' }}>Extracted Text & Metadata</h4>
            <div
              style={{
                background: '#f8f9fc',
                border: '1px solid var(--line)',
                borderRadius: '8px',
                padding: '14px',
                fontSize: '12.5px',
                lineHeight: '1.6',
                maxHeight: '260px',
                overflowY: 'auto',
                whiteSpace: 'pre-wrap',
                fontFamily: 'monospace',
              }}
            >
              {selectedSource.extracted_text || 'No extracted text available.'}
            </div>

            <div style={{ marginTop: '20px', textAlign: 'right' }}>
              <Button variant="secondary" onClick={() => setSelectedSource(null)}>
                Close
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
};
