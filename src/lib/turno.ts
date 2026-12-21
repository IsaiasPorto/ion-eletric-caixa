// Janela de acesso do funcionário (America/Bahia):
// segunda a sexta 07:00-17:30, sábado 07:00-12:30, domingo fechado.
// Administrador não tem restrição. O banco impõe a mesma regra; aqui é só
// para a tela mostrar o bloqueio sem vazar dados.

export const HORARIO_TURNO_TEXTO =
  'segunda a sexta, das 07:00 às 17:30, e sábado, das 07:00 às 12:30';

type PartesBahia = { diaSemana: number; minutos: number; data: string };

function partesBahia(agora: Date): PartesBahia {
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Bahia',
    weekday: 'short',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
  const partes = Object.fromEntries(fmt.formatToParts(agora).map((p) => [p.type, p.value]));
  const dias: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  return {
    diaSemana: dias[partes.weekday] ?? 0,
    minutos: Number(partes.hour) * 60 + Number(partes.minute),
    data: `${partes.year}-${partes.month}-${partes.day}`,
  };
}

export function turnoFuncionarioAberto(agora: Date = new Date()): boolean {
  const { diaSemana, minutos } = partesBahia(agora);
  if (diaSemana >= 1 && diaSemana <= 5) return minutos >= 7 * 60 && minutos < 17 * 60 + 31;
  if (diaSemana === 6) return minutos >= 7 * 60 && minutos < 12 * 60 + 31;
  return false;
}

const NOMES_DIA = ['domingo', 'segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado'];

export function proximaAberturaTurno(agora: Date = new Date()): string {
  const { diaSemana, minutos } = partesBahia(agora);
  // Antes das 07:00 num dia com turno: abre hoje.
  if (diaSemana >= 1 && diaSemana <= 6 && minutos < 7 * 60) return 'hoje às 07:00';
  // Procura o próximo dia com turno (segunda a sábado).
  for (let salto = 1; salto <= 7; salto += 1) {
    const dia = (diaSemana + salto) % 7;
    if (dia >= 1 && dia <= 6) {
      if (salto === 1) return 'amanhã às 07:00';
      return `${NOMES_DIA[dia]} às 07:00`;
    }
  }
  return 'segunda-feira às 07:00';
}
