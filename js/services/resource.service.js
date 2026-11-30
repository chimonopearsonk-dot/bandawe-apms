import { AppState } from '../core/state.js';
import { supabase, requireAuth } from '../core/supabase.js';
import { Storage } from './storage.js';
import { Events, EVT } from '../core/events.js';

const BUCKET = 'resources';

export const ResourceService = {

  async upload({ file, scope, cls, subject, title, year }) {
    await requireAuth();
    if (!file) throw new Error('No file selected.');
    if (!['past_paper', 'textbook'].includes(scope)) throw new Error('Invalid scope.');
    if (!cls || !subject || !title) throw new Error('Class, subject, and title are required.');

    const ext = (file.name.split('.').pop() || 'pdf').toLowerCase();
    if (ext !== 'pdf') throw new Error('Only PDF files are allowed.');

    const safeTitle = title.trim().replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 60);
    const safeClass = String(cls).replace(/\s+/g, '');
    const path = `${scope}/${safeClass}/${subject}/${Date.now()}_${safeTitle}.${ext}`;

    const { error: upErr } = await supabase.storage
      .from(BUCKET)
      .upload(path, file, {
        cacheControl: '3600',
        upsert: false,
        contentType: 'application/pdf',
      });
    if (upErr) throw new Error('Upload failed: ' + upErr.message);

    const { data: pub } = supabase.storage.from(BUCKET).getPublicUrl(path);
    const publicUrl = pub?.publicUrl;
    if (!publicUrl) throw new Error('Could not obtain public URL.');

    const { data, error } = await supabase
      .from('resources')
      .insert({
        scope, class: cls, subject, title: title.trim(),
        year: year || null,
        url: publicUrl, mime: 'application/pdf',
        size_kb: Math.round(file.size / 1024),
        uploaded_by: 'superadmin',
      })
      .select()
      .single();
    if (error) throw new Error('Save failed: ' + error.message);

    AppState.resources.unshift(data);
    Events.emit(EVT.RESOURCES_CHANGED, { id: data.id });
    return data;
  },

  async remove(id) {
    await requireAuth();
    const row = (AppState.resources || []).find(r => r.id === id);
    if (!row) throw new Error('Resource not found.');

    // Best-effort storage cleanup — extract the path after /object/public/resources/
    const match = row.url.match(/\/object\/public\/[^/]+\/(.+)$/);
    if (match?.[1]) {
      await supabase.storage.from(BUCKET).remove([match[1]]).catch(() => {});
    }

    const { error } = await supabase.from('resources').delete().eq('id', id);
    if (error) throw new Error('Delete failed: ' + error.message);

    AppState.resources = AppState.resources.filter(r => r.id !== id);
    Events.emit(EVT.RESOURCES_CHANGED, { id });
  },

  async reload() {
    await Storage.loadResources();
    Events.emit(EVT.RESOURCES_CHANGED, {});
  },
};