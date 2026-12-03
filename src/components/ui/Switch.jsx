/**
 * Chave liga/desliga — o padrão do sistema para qualquer opção que se liga e
 * desliga (configuração, preferência, coluna visível, permissão).
 *
 * O visual é o do iOS e mora no CSS, em `input[type="checkbox"]`
 * ([src/index.css](../../index.css)): checkbox de tela antiga já aparece como
 * chave sem precisar deste componente. O que ele acrescenta é o que se repetia
 * à mão em toda tela — rótulo, descrição embaixo e a linha inteira clicável.
 *
 * Para marcar itens numa lista (escolher clientes, linhas, etiquetas) **não**
 * use chave: isso é seleção, não configuração. Lá vai
 * `<input type="checkbox" className="check-selecao" />`.
 *
 *   <Switch
 *     checked={form.loja_ativa}
 *     onChange={v => setForm(f => ({ ...f, loja_ativa: v }))}
 *     label="Loja no ar"
 *     descricao="Desligada, quem abre o link vê um aviso de loja fechada."
 *   />
 */
export default function Switch({
  checked,
  onChange,
  label,
  descricao,
  disabled = false,
  pequena = false,
  // A chave antes do texto, como na lista de colunas; depois, como no iOS,
  // quando a linha ocupa a largura toda.
  chaveNoFim = false,
  style,
  className = '',
}) {
  const chave = (
    <input
      type="checkbox"
      className={pequena ? 'switch-sm' : undefined}
      checked={!!checked}
      disabled={disabled}
      onChange={e => onChange?.(e.target.checked)}
    />
  )

  return (
    <label
      className={className}
      style={{
        display: 'flex',
        alignItems: descricao ? 'flex-start' : 'center',
        gap: 12,
        cursor: disabled ? 'not-allowed' : 'pointer',
        opacity: disabled ? 0.6 : 1,
        ...style,
      }}
    >
      {!chaveNoFim && chave}

      {(label || descricao) && (
        <span style={{ flex: 1, minWidth: 0 }}>
          {label && (
            <span style={{ display: 'block', fontSize: 14, color: 'var(--text-header)' }}>
              {label}
            </span>
          )}
          {descricao && (
            <span style={{ display: 'block', fontSize: 12, color: 'var(--muted)', marginTop: 2 }}>
              {descricao}
            </span>
          )}
        </span>
      )}

      {chaveNoFim && chave}
    </label>
  )
}
