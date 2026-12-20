/**
 * Timeblock: script gratuito da sua conta Google. Guarda os dados do app num arquivo do seu Google Drive
 * (pasta "Timeblock") para o PC e o celular usarem os mesmos dados, com uma cópia por dia na subpasta "Versões".
 *
 * Como publicar (uma vez só, no computador):
 *   1. Abra https://script.google.com e clique em "Novo projeto".
 *   2. Apague o conteúdo do editor, cole TODO este arquivo e salve. Dê o nome "Timeblock".
 *   3. No menu de funções ao lado de "Depuração", escolha "autorizar" e clique em "Executar". Escolha sua conta.
 *      Se aparecer "O Google não verificou este app", clique em "Avançado" e em "Acessar Timeblock (não seguro)":
 *      o app é este script, seu, na sua conta. Marque a permissão do Google Drive.
 *   4. Clique em "Implantar" > "Nova implantação". Na engrenagem, escolha "App da Web".
 *      "Executar como": Eu. "Quem pode acessar": Qualquer pessoa. Clique em "Implantar".
 *   5. Copie a "URL do app da Web" (termina em /exec).
 *   6. No Timeblock: engrenagem > Google Drive > cole o endereço > Conectar.
 *
 * Para atualizar o código depois: cole o novo, salve e vá em "Implantar" > "Gerenciar implantações" > lápis >
 * "Versão: Nova versão" > "Implantar". O endereço continua o mesmo.
 *
 * Segurança: o primeiro aparelho que conecta registra uma chave secreta. Sem ela ninguém lê nem grava os dados,
 * mesmo com o endereço. Se perder todos os aparelhos conectados, rode "redefinirChave" e conecte de novo.
 */
const NOME_PASTA = 'Timeblock';
const NOME_ARQUIVO = 'timeblock-dados.json';
const FUSO = 'America/Sao_Paulo';
const DIAS_GUARDADOS = 60;       // cópias diárias mantidas em Versões
const OUTRAS_GUARDADAS = 30;     // cópias feitas antes de substituir os dados

function doGet() { return json_({ ok: true, servico: 'timeblock', versao: 1 }); }

function doPost(e) {
  let req;
  try { req = JSON.parse(e.postData.contents); } catch (err) { return json_({ erro: 'Pedido inválido.' }); }
  if (!req || typeof req.chave !== 'string' || req.chave.length < 24) return json_({ erro: 'Pedido sem chave.' });

  const lock = LockService.getScriptLock();
  if (!lock.tryLock(25000)) return json_({ erro: 'O Drive está ocupado. Tente de novo em instantes.' });
  try {
    const props = PropertiesService.getScriptProperties();
    const chave = props.getProperty('CHAVE');
    if (req.acao === 'registrar') {
      if (!chave) props.setProperty('CHAVE', req.chave);
      else if (chave !== req.chave) {
        return json_({ erro: 'Este script já está ligado a outro aparelho. No aparelho conectado, use "Conectar outro aparelho" e cole o link aqui.' });
      }
      return json_(info_(props));
    }
    if (!chave) return json_({ erro: 'Este script ainda não foi conectado. Conecte este aparelho de novo.' });
    if (chave !== req.chave) { Utilities.sleep(1000); return json_({ erro: 'Chave inválida. Conecte este aparelho de novo.' }); }

    switch (req.acao) {
      case 'info': return json_(info_(props));
      case 'baixar': {
        const r = info_(props), atual = lerAtual_();
        r.dados = atual ? JSON.parse(atual) : null;
        return json_(r);
      }
      case 'enviar': {
        if (!req.dados || !Array.isArray(req.dados.events)) return json_({ erro: 'Os dados enviados não parecem do Timeblock.' });
        const rev = Number(props.getProperty('REV') || 0);
        if (!req.forcar && Number(req.baseRev || 0) !== rev) {   // outro aparelho gravou antes: o app junta e envia de novo
          const r = info_(props);
          r.conflito = true;
          return json_(r);
        }
        const anterior = lerAtual_();
        if (anterior) {
          if (req.forcar) guardarCopia_(anterior, 'antes de substituir');
          guardarDia_(anterior);                                  // só na 1ª gravação de cada dia
        }
        arquivo_(true).setContent(JSON.stringify(req.dados));
        props.setProperties({ REV: String(rev + 1), ATUALIZADO: new Date().toISOString() });
        return json_(info_(props));
      }
      case 'guardarVersao': {
        if (!req.dados || typeof req.dados !== 'object') return json_({ erro: 'Nada para guardar.' });
        guardarCopia_(JSON.stringify(req.dados), 'antes de conectar');
        return json_({ ok: true });
      }
    }
    return json_({ erro: 'Ação desconhecida.' });
  } catch (err) {
    return json_({ erro: 'Erro no script: ' + err });
  } finally {
    lock.releaseLock();
  }
}

/* rode aqui no editor antes de implantar: pede a permissão do Drive e cria a pasta */
function autorizar() {
  ScriptApp.requireAllScopes(ScriptApp.AuthMode.FULL);
  pastaVersoes_();
  Logger.log('Tudo certo: a pasta "' + pasta_().getName() + '" está no seu Drive. Agora clique em Implantar > Nova implantação.');
}

/* rode só se perder todos os aparelhos conectados: o próximo que conectar registra uma chave nova */
function redefinirChave() {
  PropertiesService.getScriptProperties().deleteProperty('CHAVE');
  Logger.log('Chave apagada. Conecte o Timeblock de novo. Os dados do Drive continuam guardados.');
}

function info_(props) {
  return { ok: true, rev: Number(props.getProperty('REV') || 0), atualizado: props.getProperty('ATUALIZADO') || '' };
}
function pasta_() {
  const props = PropertiesService.getScriptProperties(), id = props.getProperty('PASTA');
  if (id) { try { const p = DriveApp.getFolderById(id); if (!p.isTrashed()) return p; } catch (e) {} }
  const p = DriveApp.createFolder(NOME_PASTA);
  props.setProperty('PASTA', p.getId());
  return p;
}
function pastaVersoes_() {
  const props = PropertiesService.getScriptProperties(), id = props.getProperty('VERSOES');
  if (id) { try { const p = DriveApp.getFolderById(id); if (!p.isTrashed()) return p; } catch (e) {} }
  const p = pasta_().createFolder('Versões');
  props.setProperty('VERSOES', p.getId());
  return p;
}
function arquivo_(criar) {
  const props = PropertiesService.getScriptProperties(), id = props.getProperty('ARQUIVO');
  if (id) { try { const f = DriveApp.getFileById(id); if (!f.isTrashed()) return f; } catch (e) {} }
  if (!criar) return null;
  const f = pasta_().createFile(NOME_ARQUIVO, '{}', 'application/json');
  props.setProperty('ARQUIVO', f.getId());
  return f;
}
function lerAtual_() {
  const f = arquivo_(false);
  if (!f) return null;
  const t = f.getBlob().getDataAsString('UTF-8');
  return t && t !== '{}' ? t : null;
}
function hoje_(formato) { return Utilities.formatDate(new Date(), FUSO, formato); }
function guardarDia_(texto) {
  const nome = hoje_('yyyy-MM-dd') + '.json', pasta = pastaVersoes_();
  if (pasta.getFilesByName(nome).hasNext()) return;
  pasta.createFile(nome, texto, 'application/json');
  limpar_(pasta, /^\d{4}-\d{2}-\d{2}\.json$/, DIAS_GUARDADOS);
}
function guardarCopia_(texto, motivo) {
  const pasta = pastaVersoes_();
  pasta.createFile(hoje_('yyyy-MM-dd HH-mm') + ' ' + motivo + '.json', texto, 'application/json');
  limpar_(pasta, /^\d{4}-\d{2}-\d{2} \d{2}-\d{2} /, OUTRAS_GUARDADAS);
}
/* manda para a lixeira do Drive as cópias mais antigas além do limite */
function limpar_(pasta, padrao, manter) {
  const arquivos = [], it = pasta.getFiles();
  while (it.hasNext()) { const f = it.next(); if (padrao.test(f.getName())) arquivos.push(f); }
  arquivos.sort(function (a, b) { return a.getName() < b.getName() ? 1 : -1; });
  arquivos.slice(manter).forEach(function (f) { f.setTrashed(true); });
}
function json_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }
