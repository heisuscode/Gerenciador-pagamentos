// Máscaras dos formulários: valores em reais, percentuais, telefone e CPF/CNPJ.
// Sem JavaScript os campos continuam aceitando os valores originais; o servidor
// também normaliza números no formato brasileiro.

const MONEY_SELECTOR = [
  'input[type="number"][step="0.01"]',
  'input[name="amount"][type="number"]',
  'input[name="principal"][type="number"]',
  'input[name="interest"][type="number"]',
  'input[name="total"][type="number"]',
  'input[name="entry"][type="number"]',
  'input[name="monthly"][type="number"]',
  'input[name="initial"][type="number"]',
  'input[name="rest_display"]',
  'input[data-money]'
].join(',');

const PHONE_SELECTOR = [
  'input[name="whatsapp"]',
  'input[name="phone"]',
  'input[name="contract_phone"]',
  'input[name="number"]',
  'input[data-phone]'
].join(',');

const DOCUMENT_SELECTOR = 'input[name="contract_document"],input[name="document"],input[data-document]';

const digitsOf = value => String(value ?? '').replace(/\D/g, '');

function groupThousands(value) {
  return value.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

function centsFromDigits(digits) {
  return digits ? digits.replace(/^0+(?=\d)/, '') : '';
}

function formatMoneyDigits(digits) {
  if (!digits) return '';
  const padded = digits.replace(/^0+/, '').padStart(3, '0');
  const reais = padded.slice(0, -2);
  const centavos = padded.slice(-2);
  return groupThousands(reais) + ',' + centavos;
}

function moneyToDigits(value) {
  const text = String(value ?? '').trim();
  if (!text) return '';
  let normalized = text.replace(/^R\$\s*/i, '').replace(/\s+/g, '');
  // Com vírgula é o formato brasileiro (1.234,56); sem vírgula, o ponto é decimal (1234.56).
  if (normalized.includes(',')) normalized = normalized.replace(/\./g, '').replace(',', '.');
  const number = Number(normalized);
  if (!Number.isFinite(number) || number < 0) return '';
  return String(Math.round(number * 100));
}

function rawMoney(value) {
  const digits = moneyToDigits(value);
  return digits ? (Number(digits) / 100).toFixed(2) : '';
}

function moneyValue(input) {
  if (!input) return NaN;
  if (input.dataset.raw !== undefined && input.dataset.raw !== '') return Number(input.dataset.raw);
  const raw = rawMoney(input.value);
  return raw === '' ? NaN : Number(raw);
}

function setMoneyValue(input, value) {
  if (!input) return;
  if (value === '' || value === null || value === undefined || !Number.isFinite(Number(value))) {
    input.value = '';
    input.dataset.raw = '';
    input.dataset.cents = '';
    return;
  }
  const cents = String(Math.round(Number(value) * 100));
  input.dataset.cents = cents;
  input.dataset.raw = (Number(cents) / 100).toFixed(2);
  input.value = formatMoneyDigits(cents);
}

function setupMoney(input) {
  if (input.dataset.maskReady === '1' || input.type === 'hidden') return;
  input.dataset.maskReady = '1';
  input.type = 'text';
  input.inputMode = 'decimal';
  input.autocomplete = 'off';

  // Guarda o valor bruto e mostra o formato brasileiro.
  if (input.value !== '') {
    const initial = rawMoney(input.value);
    setMoneyValue(input, initial === '' ? '' : Number(initial));
  }

  input.addEventListener('focus', () => input.select());
  input.addEventListener('input', () => {
    const digits = digitsOf(input.value);
    const cents = centsFromDigits(digits);
    input.dataset.cents = cents;
    input.dataset.raw = cents ? (Number(cents) / 100).toFixed(2) : '';
    input.value = formatMoneyDigits(cents);
    validateMoney(input);
  });
  input.addEventListener('blur', () => validateMoney(input));
}

function validateMoney(input) {
  if (!input.dataset.raw) {
    input.setCustomValidity('');
    return;
  }
  input.setCustomValidity(Number(input.dataset.raw) > 100000000 ? 'O valor máximo é R$ 100.000.000,00.' : '');
}

function setupDecimal(input) {
  if (input.dataset.maskReady === '1' || input.type === 'hidden') return;
  input.dataset.maskReady = '1';
  const step = String(input.getAttribute('step') || '1');
  const decimals = (step.split('.')[1] || '').length;
  const min = input.getAttribute('min');
  const max = input.getAttribute('max');
  input.type = 'text';
  input.inputMode = 'decimal';
  input.autocomplete = 'off';
  input.value = input.value.replace('.', ',');

  const clean = value => {
    let text = String(value ?? '').replace(/[^\d,]/g, '');
    const parts = text.split(',');
    if (parts.length > 2) text = parts[0] + ',' + parts.slice(1).join('');
    if (decimals && parts[1] !== undefined) {
      const list = text.split(',');
      text = list[0] + ',' + list[1].slice(0, decimals);
    }
    return text;
  };
  const validate = () => {
    const raw = input.value.replace(',', '.');
    if (raw === '') {
      input.setCustomValidity('');
      return;
    }
    const number = Number(raw);
    if (!Number.isFinite(number)) {
      input.setCustomValidity('Informe um número válido.');
    } else if (min !== null && number < Number(min)) {
      input.setCustomValidity('O valor mínimo é ' + min.replace('.', ',') + '.');
    } else if (max !== null && number > Number(max)) {
      input.setCustomValidity('O valor máximo é ' + max.replace('.', ',') + '.');
    } else {
      input.setCustomValidity('');
    }
  };

  input.addEventListener('input', () => { input.value = clean(input.value); validate(); });
  input.addEventListener('blur', () => {
    if (input.value.endsWith(',')) input.value = input.value.slice(0, -1);
    validate();
  });
}

function formatPhone(value) {
  let digits = digitsOf(value);
  if (!digits) return '';
  const original = String(value).trim();
  const international = original.startsWith('+') || (digits.startsWith('55') && digits.length > 11);
  let prefix = '';
  if (international && digits.startsWith('55')) {
    prefix = '+55 ';
    digits = digits.slice(2);
  }
  if (!digits) return prefix.trim();
  if (digits.length <= 2) return prefix + '(' + digits;
  const ddd = digits.slice(0, 2);
  const rest = digits.slice(2);
  if (rest.length <= 4) return prefix + '(' + ddd + ') ' + rest;
  const cut = rest.length - 4;
  return prefix + '(' + ddd + ') ' + rest.slice(0, cut) + '-' + rest.slice(cut);
}

function setupPhone(input) {
  if (input.dataset.maskReady === '1') return;
  input.dataset.maskReady = '1';
  input.type = 'text';
  input.inputMode = 'tel';
  input.maxLength = 20;
  input.value = formatPhone(input.value);
  input.addEventListener('input', () => { input.value = formatPhone(input.value); });
  input.addEventListener('blur', () => {
    const digits = digitsOf(input.value);
    input.setCustomValidity(!digits || (digits.length >= 10 && digits.length <= 15) ? '' : 'Informe um telefone com DDD.');
  });
}

function formatDocument(value) {
  const digits = digitsOf(value).slice(0, 14);
  if (digits.length <= 11) {
    return digits
      .replace(/^(\d{3})(\d)/, '$1.$2')
      .replace(/^(\d{3})\.(\d{3})(\d)/, '$1.$2.$3')
      .replace(/^(\d{3})\.(\d{3})\.(\d{3})(\d)/, '$1.$2.$3-$4');
  }
  return digits
    .replace(/^(\d{2})(\d)/, '$1.$2')
    .replace(/^(\d{2})\.(\d{3})(\d)/, '$1.$2.$3')
    .replace(/^(\d{2})\.(\d{3})\.(\d{3})(\d)/, '$1.$2.$3/$4')
    .replace(/^(\d{2})\.(\d{3})\.(\d{3})\/(\d{4})(\d)/, '$1.$2.$3/$4-$5');
}

function validCpf(digits) {
  if (/^(\d)\1{10}$/.test(digits)) return false;
  let sum = 0;
  for (let i = 0; i < 9; i++) sum += Number(digits[i]) * (10 - i);
  let check = (sum * 10) % 11 % 10;
  if (check !== Number(digits[9])) return false;
  sum = 0;
  for (let i = 0; i < 10; i++) sum += Number(digits[i]) * (11 - i);
  check = (sum * 10) % 11 % 10;
  return check === Number(digits[10]);
}

function validCnpj(digits) {
  if (/^(\d)\1{13}$/.test(digits)) return false;
  const calc = (length, weights) => {
    let sum = 0;
    for (let i = 0; i < length; i++) sum += Number(digits[i]) * weights[i];
    const rest = sum % 11;
    return rest < 2 ? 0 : 11 - rest;
  };
  if (calc(12, [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]) !== Number(digits[12])) return false;
  return calc(13, [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]) === Number(digits[13]);
}

function setupDocument(input) {
  if (input.dataset.maskReady === '1') return;
  input.dataset.maskReady = '1';
  input.type = 'text';
  input.inputMode = 'numeric';
  input.maxLength = 18;
  input.value = formatDocument(input.value);
  const validate = () => {
    const digits = digitsOf(input.value);
    if (!digits) {
      input.setCustomValidity('');
      return;
    }
    if (digits.length === 11) input.setCustomValidity(validCpf(digits) ? '' : 'CPF inválido.');
    else if (digits.length === 14) input.setCustomValidity(validCnpj(digits) ? '' : 'CNPJ inválido.');
    else input.setCustomValidity('Informe um CPF (11 dígitos) ou CNPJ (14 dígitos).');
  };
  input.addEventListener('input', () => { input.value = formatDocument(input.value); validate(); });
  input.addEventListener('blur', validate);
}

function normalizeForSubmit(form) {
  form.querySelectorAll('[data-mask-ready="1"]').forEach(input => {
    if (input.dataset.raw !== undefined) {
      input.value = input.dataset.raw;
    } else if (input.inputMode === 'decimal') {
      input.value = input.value.replace(',', '.');
    }
  });
}

// Os scripts são carregados com `defer`, então o documento já está pronto.
document.querySelectorAll(MONEY_SELECTOR).forEach(setupMoney);
document.querySelectorAll(PHONE_SELECTOR).forEach(setupPhone);
document.querySelectorAll(DOCUMENT_SELECTOR).forEach(setupDocument);

// Campos percentuais (`_pct`) aceitam vírgula e são enviados com ponto.
document.querySelectorAll('input[name$="_pct"]').forEach(setupDecimal);

document.querySelectorAll('form').forEach(form => {
  form.addEventListener('submit', () => normalizeForSubmit(form));
});

