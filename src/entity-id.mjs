// Home Assistant builds an entity id from the entity's name, so the name must be
// the object id spelled out: sensor.wood_stove_over_fire <-> "Wood stove over fire".
const OBJECT_ID = /^[a-z0-9]+(?:_[a-z0-9]+)*$/;

export const ownEntity = (entities, key, domain) => {
  const entityId = entities[key];
  const [actual, id, ...extra] = typeof entityId === 'string' ? entityId.split('.') : [];

  if (actual !== domain || id === undefined || extra.length) {
    throw new TypeError(`entities.${key} must look like ${domain}.some_name, got ${JSON.stringify(entityId)}`);
  }
  // Home Assistant would make a different id from the name for anything else.
  if (!OBJECT_ID.test(id)) {
    throw new TypeError(`entities.${key} (${entityId}) may only use lowercase letters, digits and single underscores between words`);
  }

  const words = id.replaceAll('_', ' ');
  return { id, name: words[0].toUpperCase() + words.slice(1) };
};

// The name and unique_id for an entity that this package creates.
export const identity = (entities, key, domain) => {
  const { id, name } = ownEntity(entities, key, domain);
  return { name, unique_id: id };
};
