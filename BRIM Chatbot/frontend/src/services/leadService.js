import api from './api';

/**
 * Leads captured by every bot the account owns.
 *
 * The list is unmasked on purpose: this is the screen the sales team calls from.
 */
export const leadService = {
  list: (params = {}) => api.get('/leads', { params }).then((r) => r.data),

  setStatus: (leadId, status) =>
    api.patch(`/leads/${leadId}`, { status }).then((r) => r.data),

  async exportCsv(params = {}) {
    const response = await api.get('/leads/export.csv', { params, responseType: 'blob' });
    const disposition = response.headers['content-disposition'] || '';
    const match = disposition.match(/filename="?([^";]+)"?/);
    const url = URL.createObjectURL(response.data);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = match ? match[1] : 'brim_leads.csv';
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
  },
};

export default leadService;
