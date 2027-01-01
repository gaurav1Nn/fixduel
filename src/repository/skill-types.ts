export interface DiscoveredSkill {
  id:string;
  name:string;
  description:string;
  content:string;
  origins:string[];
}

export interface SkillSnapshot extends DiscoveredSkill {
  approved:boolean;
  importedAt:string;
}
