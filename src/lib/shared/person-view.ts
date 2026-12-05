// "Technical details" for a signed-in person who has not chosen yet. Admins set up the systems and
// the assistants, so they start with file names, code and logs; everyone else starts in plain words.
export const defaultTechnical = (role: 'admin' | 'member'): boolean => role === 'admin';
