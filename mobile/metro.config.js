// Modules are required where they are first used instead of at launch: the fleet screen does not
// pay for the map, the player and every other screen before it draws.
const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);
const inherited = config.transformer.getTransformOptions;

config.transformer.getTransformOptions = async (...args) => {
  const options = await inherited(...args);
  return { ...options, transform: { ...options.transform, inlineRequires: true } };
};

module.exports = config;
