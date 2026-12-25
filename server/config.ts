// Public settings of the shared SpareNets account system. Both values are sent to every browser by
// design (the key is the "publishable" one); nothing in this file is a secret. Secrets never live in the repository.

export const ACCOUNTS = {
  url: 'https://ltoyrvinmkvoycekggim.supabase.co',
  key: 'sb_publishable_KK_q03RTdr2VS93XofAPIw_6dYPFSbq',
};

/** The version of the terms of use and the privacy policy: the day they were last changed. A new value asks every user to agree again. */
export const TERMS_VERSION = '2026-12-25';
