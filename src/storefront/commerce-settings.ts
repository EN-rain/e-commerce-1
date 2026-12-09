type PublicSettings = Partial<Record<string, unknown>>;

export function commerceSettings(env: PublicSettings) {
  const value = (key: string) => typeof env[key] === 'string' ? String(env[key]).trim() : '';
  const address = value('VITE_STORE_ADDRESS'), phone = value('VITE_STORE_PHONE');
  const support = value('VITE_STORE_SUPPORT_EMAIL');
  return {
    operator: value('VITE_PRIVACY_OPERATOR'),
    privacyEmail: value('VITE_PRIVACY_EMAIL'),
    retention: value('VITE_PRIVACY_RETENTION_NOTICE'),
    support, address, phone,
    shipping: value('VITE_STORE_SHIPPING_NOTICE'),
    returns: value('VITE_STORE_RETURNS_NOTICE'),
    reviewed: value('VITE_COMMERCE_POLICIES_REVIEWED') === '1'
  };
}

export function commercePolicyReady(env: PublicSettings) {
  const cfg = commerceSettings(env);
  const email = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;
  return cfg.reviewed && !!cfg.operator && email.test(cfg.privacyEmail) && !!cfg.retention &&
    email.test(cfg.support) && !!cfg.address && /^[+\d() .-]{7,30}$/.test(cfg.phone) &&
    cfg.phone.replace(/\D/g,'').length >= 7 && !!cfg.shipping && !!cfg.returns;
}
