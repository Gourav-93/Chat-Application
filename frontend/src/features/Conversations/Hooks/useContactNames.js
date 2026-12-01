import { useState } from "react";

function readNames(key) {
  try {
    return new Map(Object.entries(JSON.parse(window.localStorage.getItem(key) || "{}"))
      .filter(([, name]) => typeof name === "string"));
  } catch {
    return new Map();
  }
}

export default function useContactNames(userId) {
  const key = userId ? `sandesh.contact-names.${userId.toLowerCase()}` : null;
  const [names, setNames] = useState(() => key ? readNames(key) : new Map());

  const getContactName = (contactId) => names.get(contactId?.toLowerCase());

  const saveContactName = (contactId, value) => {
    if (!key || !contactId) return false;
    const next = readNames(key);
    const id = contactId.toLowerCase();
    const name = value.trim();
    if (name) next.set(id, name);
    else next.delete(id);
    try {
      window.localStorage.setItem(key, JSON.stringify(Object.fromEntries(next)));
      setNames(next);
      return true;
    } catch {
      return false;
    }
  };

  return { getContactName, saveContactName };
}
