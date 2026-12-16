// E-mail lembrado neste aparelho para a tela "Entrar com e-mail":
// depois do primeiro login, o app mostra o bonequinho com o e-mail embaixo
// e a pessoa só digita a senha. Guarda SOMENTE o e-mail — nunca a senha.

const CHAVE = 'ion-eletric-email-lembrado';

export function emailValido(email: string): boolean {
  return /^\S+@\S+\.\S+$/.test(email.trim());
}

export function lerEmailLembrado(): string | null {
  try {
    const bruto = window.localStorage.getItem(CHAVE);
    if (!bruto) return null;
    const email = bruto.trim().toLowerCase();
    return emailValido(email) ? email : null;
  } catch {
    return null;
  }
}

export function lembrarEmail(email: string) {
  const limpo = email.trim().toLowerCase();
  if (!emailValido(limpo)) return;
  try {
    window.localStorage.setItem(CHAVE, limpo);
  } catch {
    /* navegador sem acesso ao storage: segue sem lembrar */
  }
}

export function esquecerEmail() {
  try {
    window.localStorage.removeItem(CHAVE);
  } catch {
    /* segue */
  }
}

/** Inicial mostrada no bonequinho (primeira letra do e-mail). */
export function inicialDoEmail(email: string): string {
  const letra = email.trim().charAt(0).toUpperCase();
  return /[A-Z0-9]/.test(letra) ? letra : '?';
}
