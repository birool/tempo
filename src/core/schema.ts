// src\core\schema.ts
import type { Category, FieldDef, Prefs } from './types';

/**
 * Category-specific fields are data, not code. To add a category or a field,
 * add an entry here (or let a user create one at runtime): the form renderer,
 * the running-card chips, the entry sheet and the summaries all read these definitions.
 */

const f = {
  text: (key: string, label: string, extra: Partial<FieldDef> = {}): FieldDef => ({ key, label, type: 'text', ...extra }),
  long: (key: string, label: string, extra: Partial<FieldDef> = {}): FieldDef => ({ key, label, type: 'longtext', ...extra }),
  select: (key: string, label: string, options: string[], extra: Partial<FieldDef> = {}): FieldDef => ({ key, label, type: 'select', options, ...extra }),
  num: (key: string, label: string, unit: string, extra: Partial<FieldDef> = {}): FieldDef => ({ key, label, type: 'number', unit, ...extra }),
  range: (key: string, label: string, unit: string, extra: Partial<FieldDef> = {}): FieldDef => ({ key, label, type: 'range', unit, ...extra }),
  people: (key: string, label: string, extra: Partial<FieldDef> = {}): FieldDef => ({ key, label, type: 'people', ...extra }),
  list: (key: string, label: string, extra: Partial<FieldDef> = {}): FieldDef => ({ key, label, type: 'checklist', ...extra }),
  rating: (key: string, label: string, extra: Partial<FieldDef> = {}): FieldDef => ({ key, label, type: 'rating', ...extra }),
  date: (key: string, label: string, extra: Partial<FieldDef> = {}): FieldDef => ({ key, label, type: 'date', ...extra }),
};

interface Seed {
  id: string;
  name: string;
  color: number;
  aliases: string[];
  fields: FieldDef[];
}

export const DEFAULT_SEEDS: Seed[] = [
  {
    id: 'cat-work', name: 'Work', color: 6, aliases: ['working', 'dev', 'coding'],
    fields: [
      f.text('project', 'Project', { quick: true, remember: true, placeholder: 'Which project?' }),
      f.select('workType', 'Work type', ['Development', 'Design', 'Research', 'Marketing', 'Administration'], { quick: true }),
      f.select('priority', 'Priority', ['Low', 'Normal', 'High'], { quick: true }),
      f.text('deliverable', 'Deliverable', { placeholder: 'What will exist when this is done?' }),
      f.long('outcome', 'Outcome', { placeholder: 'What came of it?' }),
    ],
  },
  {
    id: 'cat-meetings', name: 'Meetings', color: 4, aliases: ['meeting', 'sync', 'standup', 'call'],
    fields: [
      f.select('meetingType', 'Type', ['1:1', 'Team', 'Client', 'Interview', 'Planning', 'Review'], { quick: true }),
      f.people('participants', 'Participants', { quick: true, placeholder: 'Add a name' }),
      f.text('project', 'Project', { remember: true }),
      f.long('agenda', 'Agenda'),
      f.long('decisions', 'Decisions'),
      f.list('actions', 'Action items'),
      f.date('followUp', 'Follow-up date'),
    ],
  },
  {
    id: 'cat-learning', name: 'Learning', color: 1, aliases: ['study', 'studying', 'learn', 'course', 'class'],
    fields: [
      f.text('subject', 'Subject', { quick: true, remember: true, placeholder: 'What are you learning?' }),
      f.text('resource', 'Resource', { quick: true, remember: true, placeholder: 'Course, video, paper…' }),
      f.text('objective', 'Objective'),
      f.num('progress', 'Progress', '%'),
      f.long('takeaways', 'Key takeaways'),
    ],
  },
  {
    id: 'cat-reading', name: 'Reading', color: 3, aliases: ['read', 'book'],
    fields: [
      f.text('book', 'Book or publication', { quick: true, remember: true, placeholder: 'Title' }),
      f.range('pages', 'Pages', 'p.', { quick: true, remember: true }),
      f.text('author', 'Author', { remember: true }),
      f.select('purpose', 'Purpose', ['Pleasure', 'Study', 'Research', 'Skimming']),
      f.long('highlights', 'Highlights'),
      f.long('takeaways', 'Key takeaways'),
    ],
  },
  {
    id: 'cat-exercise', name: 'Exercise', color: 2, aliases: ['run', 'running', 'gym', 'workout', 'training', 'walk', 'yoga'],
    fields: [
      f.select('exerciseType', 'Type', ['Run', 'Walk', 'Strength', 'Cycling', 'Swim', 'Yoga', 'Mobility'], { quick: true, remember: true }),
      f.rating('intensity', 'Intensity', { quick: true }),
      f.num('distance', 'Distance', 'km', { quick: true }),
      f.long('sets', 'Exercises, sets and reps'),
    ],
  },
  {
    id: 'cat-travel', name: 'Travel', color: 0, aliases: ['commute', 'trip', 'flight', 'drive'],
    fields: [
      f.text('destination', 'Destination', { quick: true }),
      f.select('transport', 'Transport', ['Walk', 'Bike', 'Bus', 'Metro', 'Train', 'Car', 'Flight', 'Ferry'], { quick: true }),
      f.text('purpose', 'Purpose'),
    ],
  },
  { id: 'cat-personal', name: 'Personal', color: 5, aliases: [], fields: [] },
  { id: 'cat-health', name: 'Health', color: 2, aliases: ['doctor', 'therapy', 'meditation'], fields: [] },
  { id: 'cat-household', name: 'Household', color: 1, aliases: ['chores', 'cleaning', 'cooking', 'laundry'], fields: [] },
  { id: 'cat-social', name: 'Social', color: 4, aliases: ['friends', 'family', 'dinner'], fields: [] },
  { id: 'cat-creative', name: 'Creative', color: 6, aliases: ['drawing', 'music', 'writing', 'design'], fields: [] },
  { id: 'cat-finance', name: 'Finance', color: 7, aliases: ['budget', 'taxes', 'invoices', 'banking'], fields: [] },
  { id: 'cat-entertainment', name: 'Entertainment', color: 3, aliases: ['movie', 'tv', 'game', 'gaming', 'show'], fields: [] },
  { id: 'cat-rest', name: 'Rest', color: 5, aliases: ['break', 'nap', 'sleep', 'lunch'], fields: [] },
];

export function seedCategories(now: number): Record<string, Category> {
  const out: Record<string, Category> = {};
  for (const s of DEFAULT_SEEDS) {
    out[s.id] = { ...s, fields: s.fields.map((x) => ({ ...x })), createdAt: 0, updatedAt: 0 };
  }
  void now;
  return out;
}

export const DEFAULT_PREFS: Prefs = {
  dayStartHour: 7,
  dayEndHour: 23,
  dayChange: 0,
  minGapMinutes: 10,
  awayMinutes: 45,
  planHours: 6,
  updatedAt: 0,
};

/** Colour index for a category created at runtime: stable per name, never a default-seed collision on purpose. */
export function colorForName(name: string): number {
  let h = 5381;
  const k = name.trim().toLowerCase();
  for (let i = 0; i < k.length; i++) h = ((h << 5) + h + k.charCodeAt(i)) | 0;
  return Math.abs(h) % 8;
}
