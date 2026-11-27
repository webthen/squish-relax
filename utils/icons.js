function getIcons(dark) {
  const t = dark ? 'dark' : 'light';
  return {
    moon: `/assets/icons/moon-${t}.png`,
    sun: `/assets/icons/sun-${t}.png`,
    soundOff: `/assets/icons/soundOff-${t}.png`,
    soundOn: `/assets/icons/soundOn-${t}.png`,
    tag: `/assets/icons/tag-${t}.png`,
    breath: `/assets/icons/breath-${t}.png`,
    share: `/assets/icons/share-${t}.png`,
    reset: `/assets/icons/reset-${t}.png`,
    check: '/assets/icons/check.png',
  };
}

module.exports = { getIcons };
