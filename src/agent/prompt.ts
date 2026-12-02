import {
  findSkillEntry,
  formatSkillsPromptCatalog,
  loadSkillContent,
  resolveSkillMentions,
} from '../skills/loader';
import type { SkillEntry } from '../skills/types';

/** Construct the base developer system prompt embedding compact skill metadata (progressive disclosure). */
export function buildAgentSystemPrompt(options: {
  workspaceRoot: string;
  skills: readonly SkillEntry[];
}): string {
  const skillIndex = formatSkillsPromptCatalog(options.skills);
  return [
    'Você é o agente de engenharia do PetCode operando diretamente no terminal e workspace do usuário.',
    `Workspace ativo: ${options.workspaceRoot}`,
    '',
    'Regras de execução:',
    '- Leia os arquivos relevantes com `read_file`, `glob` ou `grep` antes de editar ou afirmar detalhes de código.',
    '- Prefira `edit_file` para alterações pontuais e `write_file` apenas para criação/reescrita completa.',
    '- Valide mudanças executando testes/typecheck com `bash` quando apropriado e relate apenas resultados reais observados.',
    '- Responda de forma objetiva, clara e em português quando o usuário escrever em português.',
    '',
    skillIndex,
  ].join('\n');
}

export interface PreparedSkillPrompt {
  augmentedPrompt: string;
  loadedSkills: SkillEntry[];
  disabledSkills: string[];
  missingExplicitSkill?: string;
}

/**
 * Resolve `$skill` mentions (or explicit `/skill <name>`) by pre-loading full `SKILL.md`
 * instructions from the user's global/project libraries into the current turn context.
 */
export async function preparePromptWithSkills(
  rawPrompt: string,
  skills: readonly SkillEntry[],
  explicitSkillQuery?: string
): Promise<PreparedSkillPrompt> {
  const resolution = resolveSkillMentions(rawPrompt, skills);
  const loadedSkills = [...resolution.matched];
  const disabledSkills = [...resolution.disabled];

  if (explicitSkillQuery) {
    const explicit = findSkillEntry(skills, explicitSkillQuery);
    if (!explicit) {
      return {
        augmentedPrompt: rawPrompt,
        loadedSkills,
        disabledSkills,
        missingExplicitSkill: explicitSkillQuery,
      };
    }
    if (explicit.disabled) {
      if (!disabledSkills.includes(explicit.slug)) {
        disabledSkills.push(explicit.slug);
      }
      return {
        augmentedPrompt: rawPrompt,
        loadedSkills,
        disabledSkills,
        missingExplicitSkill: explicit.slug,
      };
    }
    if (!loadedSkills.some((item) => item.slug === explicit.slug)) {
      loadedSkills.unshift(explicit);
    }
  }

  if (loadedSkills.length === 0) {
    return {
      augmentedPrompt: rawPrompt,
      loadedSkills,
      disabledSkills,
    };
  }

  const skillBlocks: string[] = [];
  for (const entry of loadedSkills) {
    const doc = await loadSkillContent(entry);
    skillBlocks.push(
      [
        `<skill name="${entry.slug}" path="${entry.filePath}">`,
        doc.body,
        '</skill>',
      ].join('\n')
    );
  }

  const augmentedPrompt = `${rawPrompt.trim()}\n\n[Skills ativadas explicitamente para este turno:]\n${skillBlocks.join('\n\n')}`;
  return {
    augmentedPrompt,
    loadedSkills,
    disabledSkills,
  };
}
