import { isMobileDevice } from '@/lib/plataforma'

/**
 * Normaliza telefone brasileiro para o formato DDI+DDD+número (ex.: 5538999990000).
 *
 * Regra não ambígua por comprimento:
 * - 10 ou 11 dígitos (nacional: DDD + número) → sempre prefixa DDI 55.
 * - 12 ou 13 dígitos começando com 55 → já tem DDI, mantém.
 * - Caso contrário, devolve os dígitos como estão (não adivinha internacional).
 *
 * Corrige o caso do DDD 55: `(55) 99999-0000` → `5555999990000` (sem duplicar DDI).
 */
export function normalizarTelefoneWhatsApp(telefone: string): string {
  const digits = telefone.replace(/\D/g, '')
  if (digits.length === 0) return ''
  if (digits.length === 10 || digits.length === 11) return `55${digits}`
  if (digits.startsWith('55') && (digits.length === 12 || digits.length === 13)) {
    return digits
  }
  return digits
}

/** Valida telefone brasileiro para WhatsApp (55 + DDD + número). */
export function resolverTelefoneWhatsAppCliente(telefone?: string | null): {
  numero: string
  exibicao: string
} {
  const exibicao = telefone?.trim() ?? ''
  if (!exibicao) {
    throw new Error('Cliente sem WhatsApp cadastrado.')
  }
  const numero = normalizarTelefoneWhatsApp(exibicao)
  if (!/^55\d{10,11}$/.test(numero)) {
    throw new Error('WhatsApp do cliente inválido. Verifique o cadastro.')
  }
  return { numero, exibicao }
}

/**
 * URL do WhatsApp com texto preenchido, por plataforma.
 *
 * Desktop: `https://web.whatsapp.com/send?phone=<numero>&text=<texto>`
 *   (abre direto no WhatsApp Web, sem o redirect intermediário de api.whatsapp.com).
 * Mobile: `https://wa.me/<numero>?text=<texto>` (abre o app — comportamento preservado).
 *
 * Sem telefone válido → monta só com a mensagem (usuário escolhe o contato).
 *
 * `opts.isMobile` permite forçar a plataforma (testes); por padrão detecta o dispositivo.
 */
export function buildWhatsAppUrl(
  telefone: string | null | undefined,
  mensagem: string,
  opts?: { isMobile?: boolean }
): string {
  const text = encodeURIComponent(mensagem)
  const isMobile = opts?.isMobile ?? isMobileDevice()

  let numero = ''
  const raw = telefone?.trim()
  if (raw) {
    try {
      numero = resolverTelefoneWhatsAppCliente(raw).numero
    } catch {
      numero = ''
    }
  }

  if (isMobile) {
    return numero ? `https://wa.me/${numero}?text=${text}` : `https://wa.me/?text=${text}`
  }

  return numero
    ? `https://web.whatsapp.com/send?phone=${numero}&text=${text}`
    : `https://web.whatsapp.com/send?text=${text}`
}

export type ResultadoAbrirWhatsApp = {
  url: string
  /** true se uma nova aba/janela foi obtida; false se o popup foi realmente bloqueado */
  aberta: boolean
}

/**
 * Oferece alternativa explícita quando o navegador bloqueia a nova aba.
 * Nunca redireciona a janela atual do BoxGestor.
 */
export async function oferecerAlternativaWhatsAppBloqueado(
  url: string
): Promise<'copiado' | 'prompt'> {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(url)
      window.alert(
        'O navegador bloqueou a abertura do WhatsApp em nova aba.\n\n' +
          'O link foi copiado. Cole em uma nova aba ou permita pop-ups para o BoxGestor e tente de novo.\n\n' +
          'A página do BoxGestor permanece aberta.'
      )
      return 'copiado'
    }
  } catch {
    // cai no prompt
  }

  window.prompt(
    'O navegador bloqueou a abertura do WhatsApp. Copie o link abaixo e abra em uma nova aba (BoxGestor permanece aberto):',
    url
  )
  return 'prompt'
}

/**
 * Abre o WhatsApp com a mensagem pronta, sempre em nova aba.
 * Deve ser chamado de forma síncrona no clique (sem await antes),
 * senão o navegador bloqueia a nova aba.
 *
 * Desktop → WhatsApp Web direto; Mobile → app via wa.me.
 *
 * Detecção de popup bloqueado:
 * - Abre `about:blank` SEM `noopener` para obter um handle real do Window.
 * - Anula `opener` e só então navega a nova aba para a URL do WhatsApp.
 * - Assim `null` indica bloqueio real — diferente de `window.open(url, …, 'noopener')`,
 *   que pode retornar `null` mesmo com a aba aberta.
 *
 * IMPORTANTE: NÃO há fallback para `window.location.href` / assign / replace
 * na aba atual. Se o popup for bloqueado, oferece alternativa explícita
 * (copiar link / prompt) e o BoxGestor permanece intacto.
 */
export function abrirWhatsApp(params: {
  telefone: string | null | undefined
  mensagem: string
}): ResultadoAbrirWhatsApp {
  const url = buildWhatsAppUrl(params.telefone, params.mensagem)
  const popup = window.open('about:blank', '_blank')
  if (!popup) {
    void oferecerAlternativaWhatsAppBloqueado(url)
    return { url, aberta: false }
  }

  try {
    popup.opener = null
  } catch {
    // ignore
  }

  try {
    // Navega somente a nova aba. Se falhar, fecha a aba vazia e oferece alternativa.
    if (!/^https:\/\/(web\.whatsapp\.com|wa\.me)\b/i.test(url)) {
      throw new Error('URL de destino WhatsApp inválida.')
    }
    popup.location.href = url
    return { url, aberta: true }
  } catch {
    try {
      popup.close()
    } catch {
      // ignore
    }
    void oferecerAlternativaWhatsAppBloqueado(url)
    return { url, aberta: false }
  }
}

/**
 * @deprecated Use `abrirWhatsApp({ telefone, mensagem })`.
 * Mantido como wrapper compatível com os consumidores existentes.
 */
export function abrirWhatsAppWeb(
  telefone: string | null | undefined,
  mensagem: string
): ResultadoAbrirWhatsApp {
  return abrirWhatsApp({ telefone, mensagem })
}
