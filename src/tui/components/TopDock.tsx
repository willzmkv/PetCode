import { Box, Text } from 'ink';
import React from 'react';
import type { PetSnapshot } from '../../contracts/events';
import { PetLcdPanel } from './PetLcdPanel';

export interface TopDockConnectionInfo {
  provider: string;
  model: string;
  connected: boolean;
  enabledSkillsCount: number;
  busy: boolean;
  spinnerChar?: string;
}

export interface TopDockProps {
  snapshot: PetSnapshot;
  columns?: number;
  connection?: TopDockConnectionInfo;
}

const SIDE_INFO_MIN_COLS = 82;

/**
 * Top-docked pet LCD and vital bars for medium-width terminals (60..104 cols).
 * Pairs the fixed 52-col Half-Block LCD beside a compact connection/shortcuts HUD when width allows,
 * eliminating blank dead space and making active provider, skills, and keybindings immediately legible.
 */
export const TopDock: React.FC<TopDockProps> = React.memo(
  ({ snapshot, columns = 80, connection }) => {
    const showSideCard = Boolean(connection) && columns >= SIDE_INFO_MIN_COLS;
    const statusText = connection?.busy
      ? `${connection.spinnerChar ?? '*'} Trabalhando... (Esc cancela)`
      : snapshot.stateLabel;

    return (
      <Box flexDirection="column">
        <Box flexDirection="row">
          <PetLcdPanel
            snapshot={snapshot}
            width={connection ? 52 : undefined}
            flexShrink={0}
          />
          {showSideCard && connection && (
            <Box
              flexDirection="column"
              flexGrow={1}
              marginLeft={1}
              borderStyle="single"
              paddingX={1}
            >
              <Text bold wrap="truncate-end">
                CONEXÃO &amp; ATALHOS
              </Text>
              <Text wrap="truncate-end">
                {connection.connected ? '● Conectado' : '○ Sem provedor'}: {connection.provider}
              </Text>
              <Text wrap="truncate-end" dimColor>
                Modelo: {connection.model} (/model)
              </Text>
              <Text wrap="truncate-end" dimColor>
                Skills: {connection.enabledSkillsCount} ativas ($skill)
              </Text>
              <Text wrap="truncate-end">Status: {statusText}</Text>
              <Box flexDirection="column" marginTop={1}>
                <Text dimColor wrap="truncate-end">
                  /auth login   conectar CLI/OAuth
                </Text>
                <Text dimColor wrap="truncate-end">
                  /skills       ver/ativar skills
                </Text>
                <Text dimColor wrap="truncate-end">
                  /compact      banho + resumir
                </Text>
                <Text dimColor wrap="truncate-end">
                  /resume /help listar comandos
                </Text>
              </Box>
            </Box>
          )}
        </Box>
        {!showSideCard && connection && (
          <Box borderStyle="single" paddingX={1}>
            <Text wrap="truncate-end">
              {connection.connected ? '●' : '○'} {connection.provider}/{connection.model} ·{' '}
              {connection.enabledSkillsCount} skills · /auth /model /skills · {statusText}
            </Text>
          </Box>
        )}
      </Box>
    );
  }
);
