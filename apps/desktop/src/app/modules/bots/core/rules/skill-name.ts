export function friendlySkillName(name: string, learned = false): string {
  if (name === 'doctor_golem') return 'Medic';
  const visible = learned && name.includes('__') ? name.slice(name.lastIndexOf('__') + 2) : name;
  const words = visible.replace(/_/g, ' ').replace(/\s+/g, ' ').trim();
  if (words.length === 0) {
    return name;
  }
  return words.charAt(0).toUpperCase() + words.slice(1);
}
