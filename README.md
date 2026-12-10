# Genesys Cloud Promote

Applicazione web per promuovere oggetti Genesys Cloud da un ambiente all'altro (dev → test → prod),
con analisi delle dipendenze e confronto con il target prima di scrivere.

## Funzioni

1. **Login con Genesys Cloud**: ogni utente entra con il proprio account dell'org di login
   (OAuth Authorization Code + PKCE), con accesso eventualmente limitato a un ruolo Genesys o a un elenco di email.
2. **Ambienti**: ogni org Genesys Cloud è registrata con la propria regione e il proprio OAuth client
   (Client Credentials). Il secret è salvato cifrato (AES-256-GCM) e non viene mai restituito dalle API.
   Un ambiente può essere marcato "solo sorgente" (es. produzione in sola lettura) o "protetto"
   (i plan verso di esso richiedono l'approvazione di una seconda persona).
3. **Porting**:
   - scelta di sorgente e target;
   - elenco degli oggetti del sorgente per tipo, raggruppati (vedi *Tipi supportati*), e selezione multipla anche tra tipi diversi;
   - **analisi**: albero delle dipendenze di ogni oggetto, con lo stato sul target per ciascun nodo:
     *Mancante*, *Presente uguale*, *Presente diverso* (con l'elenco dei campi diversi, es. `config.request.requestUrlTemplate`),
     *Presente* (esiste, contenuto non confrontato: flow mai pubblicati). I flow si confrontano sulla configurazione
     dell'ultima versione (descrizione, tipo, azioni e riferimenti per nome), gli script sul contenuto esportato
     (pagine, componenti, azioni, variabili; l'export è più lento, conta con molti script). Gli ID diventano `<id>`
     anche dentro testi e URI (es. `custom_-_<id>` delle Data Actions). L'icona *Differenze* apre il confronto riga per riga tra sorgente
     e target, sullo stesso contenuto normalizzato usato dall'analisi, nel verso del porting: `+` righe portate sul
     target, `-` righe rimosse dal target;
   - per ogni oggetto si sceglie **Porta** (crea o sovrascrive) oppure, in alternativa, **Usa quella del target** se
     l'oggetto esiste già sul target, **Salta** se manca (i riferimenti a quell'oggetto restano scoperti);
     gli oggetti scelti (primo livello dell'albero) partono da **Porta** (modificabile);
     accanto a *Simula* un filtro mostra l'elenco dei soli oggetti con una certa azione;
     *Analizza dipendenze* riparte sempre da zero (toglie l'analisi precedente, la simulazione e le scelte);
   - **Simula (plan)** calcola e salva il piano delle modifiche sul target senza scrivere nulla;
     la selezione resta disponibile e il plan si apre in un pannello laterale;
   - **Approva** (sui target protetti, da una persona diversa da chi ha creato il plan);
   - **Esegui il plan** applica esattamente il piano salvato, una sola volta, dopo aver verificato che il target
     non sia cambiato. Prima di scrivere salva lo stato attuale degli oggetti che aggiorna;
   - **Ripristina lo stato precedente** (su un'esecuzione): crea una simulazione di ripristino che riporta gli oggetti
     aggiornati com'erano prima e cancella quelli creati; poi approvazione ed esecuzione come per ogni rilascio;
   - **File del plan**: scarica in `.tar.gz` la configurazione Terraform che viene applicata, con i file dei flow e degli
     script, l'output del plan e il riepilogo (senza state);
   - **Note di rilascio** (su un'esecuzione): documento Markdown con chi ha simulato, approvato ed eseguito, quando,
     oggetti portati, modifiche applicate, avvisi e log.
4. **Storico**: simulazioni ed esecuzioni con stato del plan, modifiche, chi ha simulato, approvato ed eseguito,
   risorse scritte, log e output (audit).
5. **Disaster Recovery** (tab dedicato): porta la configurazione, anche solo minima, da un ambiente a un altro.
   Si scelgono i tipi (preset *Configurazione minima*, *Tutto*, *Nessuno*) e per ciascuno tutti gli oggetti oppure solo
   alcuni (*Scegli*); poi stessa analisi delle dipendenze, simulazione, approvazione, esecuzione e ripristino del
   porting. Scelte e analisi sono separate da quelle del tab Porting. Oltre ai tipi del catalogo si possono scegliere
   tutte le altre risorse del provider (116, tipi interi): esportate dal sorgente, abbinate al target per nome
   (aggiornate se presenti, create altrimenti), con avvisi per valori legati all'ambiente, sicurezza, segreti e ID
   senza corrispondenza.
   **Avvio da chiamata HTTPS (profili DR):** la scelta del tab si salva come *profilo DR* con un nome. Chi ha fatto
   login su entrambe le org avvia il DR con `POST /api/dr/run` e `{"profile", "sourceToken", "targetToken"}`: analisi,
   scelte automatiche, simulazione ed esecuzione senza approvazione, solo verso ambienti con
   *Ambiente DR: esecuzione automatica*. Dettagli in [Disaster Recovery da chiamata](#disaster-recovery-da-chiamata).
6. **Backup** (tab dedicato): export in sola lettura di un ambiente, **completo** (tutto ciò che il provider esporta,
   utenti, membri, telefonia e sicurezza compresi: backup esatto) oppure dei soli tipi scelti, con file dei Flows, degli Scripts, audio dei Prompts, state con gli ID e `BACKUP.json`. L'archivio viene
   salvato cifrato sul server (`BACKUP_DIR`, volume `backups` con Docker) e si scarica dalla pagina del backup; si
   conservano gli ultimi `BACKUP_KEEP` (predefinito 30). Nessuna simulazione né approvazione: non scrive sulle org.
7. **Rilasci (tag)** (tab dedicato): un tag di un ambiente target raccoglie più esecuzioni dello stesso pacchetto
   (es. prima le Queues, poi gli Scripts); si sceglie o si crea quando si esegue il plan, accanto a *Esegui il plan*: si scrive il nome nel campo e si sceglie *Crea il rilascio* (facoltativo, nome proposto
   incrementando l'ultimo). Dopo ogni esecuzione si salva la versione di ogni oggetto scritto, letta dal target: per
   ogni oggetto vale l'ultima portata, un'esecuzione interrotta conta solo per gli oggetti scritti, un ripristino toglie
   dal tag le versioni annullate. Il tag si confronta con il sistema live o con un altro tag (anche di un altro
   ambiente), si chiude per fissarne il contenuto e si può **promuovere** in un altro ambiente (porting precompilato).
8. **Tema chiaro, scuro o come il sistema**, dal pulsante nell'intestazione; la scelta resta salvata nel browser.
9. **Scelta degli ambienti con ricerca**: nei campi Sorgente e Target (Porting, Disaster Recovery, Backup, Rilasci) si
   digita parte del nome o della regione; gli ambienti sono in ordine alfabetico.
10. **Ordinamento e filtro delle tabelle** per nome e per tipo (ordinando per entrambi il tipo raggruppa e il nome
   ordina dentro il gruppo), dall'intestazione della colonna. Nell'albero dell'analisi il filtro per tipo (più tipi
   insieme, anche con il filtro per azione) mostra gli oggetti come elenco, ognuno una volta sola.
   Con alberi grandi (oltre 300 righe) si apre solo il primo livello; *Espandi tutto* / *Comprimi tutto* sopra l'albero.

## Tipi supportati

| Gruppo | Tipi |
|---|---|
| Architect | Flows, Flow Outcomes, Flow Milestones, Schedules, Schedule Groups, User Prompts, Scripts, Data Tables, Emergency Groups, Triggers |
| Routing | Queues, ACD Skills, Wrap-up Codes, Languages, Skill Expression Groups |
| Integrations | Integrations, Data Actions |
| Outbound | Campaigns, Messaging Campaigns, Campaign Sequences, Contact Lists, Contact List Filters, DNC Lists, Call Analysis Response Sets, Rule Sets, Digital Rule Sets, Campaign Rules, Attempt Limits, Callable Time Sets, File Specification Templates, Wrap-up Code Mappings |
| Messaging | Messenger Configurations, Messenger Deployments, Supported Content |
| Canned Responses | Libraries, Responses, Assets |
| People & Permissions | Divisions, Groups (con i Roles assegnati), Work Teams, Roles |

### Regole di sicurezza applicate automaticamente

- **Campaigns e Campaign Sequences arrivano spente** sul target (`campaign_status`/`status` = `off`): si avviano a mano dopo il rilascio.
- **Impostazioni legate all'org si scelgono sul target** (Campaigns, Queues e Data Actions). Nell'analisi, sulla riga dell'oggetto
  da portare, si sceglie:
  - **Site ed Edge Group** (Campaign; callback della Queue), proposti per nome uguale a quelli del sorgente;
  - **indirizzo email in uscita** della Queue (dominio + Email Route) ed eventuale elenco completo degli indirizzi,
    proposti per parte prima della `@` uguale a quella del sorgente (i domini di solito cambiano tra org);
  - **numero in uscita** (Queue: Calling Party Number; Campaign: Caller Address): quello del target se l'oggetto esiste
    già, altrimenti da inserire a mano. Obbligatorio per le Campaigns che lo avevano; per le Queues vuoto = nessun numero;
  - **indirizzi di messaggistica in uscita** della Queue (numero SMS, WhatsApp, Open Messaging), se presenti sul sorgente:
    proposto il valore attuale del target, si sceglie tra quelli del target; vuoto = nessuno;
  - **URL e header costanti** delle Data Actions (es. host di test e di produzione, chiavi fisse): proposti i valori della
    Data Action sul target se esiste, altrimenti quelli del sorgente; modificabili, obbligatori. Gli header con template
    (`${credentials...}`, `${input...}`) non si toccano; le Function Data Actions non hanno URL.

  Senza le scelte obbligatorie la simulazione non parte; il worker verifica che i valori scelti esistano sul target.
- **Membri delle Queues mai portati né toccati**: non vengono esportati (`members`, Groups, Teams, Skill Groups).
  Sul target la Queue ha `ignore_members = true`, quindi i membri presenti restano; Groups, Teams e Skill Groups sono
  quelli del target se la Queue esiste già, nessuno se è nuova. Gli indirizzi di messaggistica in uscita (SMS, WhatsApp,
  Open Messaging) sono quelli del target se la Queue esiste già, altrimenti nessuno.
- **Groups**: i membri (`member_ids`, `owner_ids`) non vengono esportati, sul target restano quelli presenti. I **Roles
  assegnati** al Group sul sorgente, con le loro Divisions, vengono assegnati anche sul target (`genesyscloud_group_roles`,
  costruito dal worker): Role riusato o portato nello stesso rilascio, Division abbinata per nome (`*` = tutte). Le
  assegnazioni del Group sul target vengono sostituite da quelle del sorgente; un Group senza Roles sul sorgente non tocca
  quelle del target. Un Role o una Division non disponibili sul target fermano la simulazione con l'elenco.
- **Work Teams**: i membri (`member_ids`) non vengono esportati, sul target restano quelli presenti.
- **Riferimenti scoperti**: se un oggetto portato cita un oggetto che non esiste sul target e non viene portato, la
  simulazione si ferma con l'elenco (prima era solo un avviso e l'errore arrivava in esecuzione).
- **Analisi non più attuale**: se un oggetto da creare nel frattempo esiste sul target, o se nella configurazione resta
  l'ID di un oggetto del sorgente che non compare nell'analisi, la simulazione si ferma e chiede di rifare l'analisi.
- **Roles e licenze del target**: il target può avere licenze diverse dal sorgente (es. sviluppo CX3, target CX1). In simulazione il worker legge i permessi disponibili sul target (`GET /api/v2/authorization/permissions`) e confronta ogni permesso `domain:entity:action` dei Roles portati (un `*` vale se il domain o l'entity esistono sul target). Un permesso non disponibile **ferma la simulazione** con l'elenco. Con l'opzione **"Porta senza i permessi non disponibili"** sulla riga del Role, quei permessi vengono tolti (una policy senza più action viene tolta intera): ogni rimozione compare nel log e negli avvisi del plan ("Da leggere prima di approvare"). Se in seguito il target ottiene le licenze, i permessi si aggiungono rifacendo il porting del Role.
- **Data Actions con contract cambiato**: il provider non può aggiornarle e le ricrea (cancella e crea, nuovo ID). Il plan è bloccato finché sulla riga della Data Action non si attiva *Consenti la ricreazione*; la scelta è per oggetto. Con l'opzione, il plan elenca negli avvisi chi la usa sul target (Dependency Tracking): gli oggetti portati nello stesso rilascio ricevono il nuovo ID, gli altri restano con quello vecchio e vanno portati o ripubblicati. Il ripristino la ricrea com'era prima.
- **Scripts esistenti con nome duplicato sul target**: il provider aggiorna lo Script per ID ma poi lo ricerca per nome e si ferma se ne trova più di uno (problema noto del provider). La simulazione lo verifica prima e si ferma con gli ID delle copie, da rinominare o eliminare sul target.
- **Flow Outcomes e Flow Milestones**: sono citati dai Flows (azioni *Initialize/Set Flow Outcome* e *Set Flow Milestone*) e compaiono come loro dipendenze; si portano con nome, descrizione e Division, o si usa quello del target con lo stesso nome. Portati nello stesso rilascio, vengono creati prima dei Flows che li usano.
- **Triggers (Process Automation)**: si portano Topic, condizioni (`matchCriteria`), Data Format e tempi; il Workflow di destinazione è una dipendenza e viene portato o abbinato per nome come gli altri Flows. Gli ID citati nelle condizioni (es. Queue, Campaign) vengono rimappati sugli oggetti del target; un ID non riconosciuto, come un utente, ferma la simulazione, perché sul target la condizione non scatterebbe mai.
- **Bot Connector nei Flows**: le azioni *Call Bot Connector* citano integration, bot e versione per nome (`botIntegration: <integration>: <bot>: <versione>`), che di solito cambiano tra ambienti (es. `ChatBot_ISPS_test` v2 in sviluppo, `ChatBot_ISPS` v5 in produzione). Nella pagina Ambienti, sull'ambiente target, il pulsante *Bot Connector* imposta le regole di sostituzione (integration sorgente facoltativa, bot sorgente, versione sorgente o tutte → integration, bot e versione del target; i valori del target sono proposti leggendo l'org). In simulazione le regole vengono applicate ai file YAML dei Flows portati e ogni riferimento è verificato sul target (`/api/v2/integrations/botconnector/{id}/bots`): un bot o una versione assenti fermano la simulazione con i valori disponibili; bot non leggibili danno solo un avviso.
- **Scripts predefiniti delle Queues**: l'export del provider non include `default_script_ids` (Script predefinito per media: CALL, CALLBACK, CHAT, EMAIL, MESSAGE), quindi la coda arrivava sul target senza Script. Il worker lo rilegge dal sorgente (`defaultScripts`) prima della rimappatura: l'ID diventa quello dello Script del target (*Usa quella del target*) o il riferimento allo Script portato nello stesso rilascio; uno Script assente dall'analisi ferma la simulazione. Gli script predefiniti di Genesys (*Default Inbound Script*…), che non sono oggetti Script, non si toccano. Lo stesso vale per lo stato salvato per il ripristino.
- **Voci TTS dei Flows verificate sul target**: in simulazione si leggono dai file YAML esportati le voci dei blocchi
  `textToSpeech` di ogni lingua e si controlla che il target le abbia per la stessa lingua (`/api/v2/tts/engines`). Una
  voce mancante ferma la simulazione con le voci disponibili, invece di far fallire la pubblicazione a metà esecuzione;
  se l'elenco del target non è leggibile si prosegue con un avviso.
- **Gli utenti non si portano mai**: né come membri od owner di Groups e Queues, né come assegnatari dei Roles. Un Role
  con una condizione su un utente specifico ferma la simulazione (l'ID dell'utente è diverso sul target).
- **Dati delle Data Tables (opzionale)**: di default si porta solo la struttura. Con *Porta anche i dati (righe)* sulla riga
  della Data Table si copiano anche le righe: quelle con la stessa chiave sul target vengono aggiornate, quelle presenti
  solo sul target restano invariate (nessuna cancellazione). I valori sono copiati così come sono: eventuali ID di
  oggetti del sorgente scritti nelle celle non vengono rimappati. Richiede Terraform 1.5 o successivo.
- **Data Actions predefinite di Genesys** (statiche, tag *predefinita*): esistono in ogni org con la loro Integration e
  non si possono creare né modificare, quindi non si portano: si usa quella del target (azione *Porta* non disponibile).
- **Le Contact Lists si portano senza contatti**: viene creata la struttura (colonne, numeri, Attempt Limit), i dati non escono dal sorgente.
- **Canned Response Assets**: il file viene scaricato dal sorgente e caricato sul target. I link all'asset presenti nel
  testo delle Responses vengono riscritti con l'URL dell'asset sul target: se l'asset è già sul target si usa il suo URL,
  se viene caricato nello stesso rilascio si usa il riferimento Terraform `content_location` (valorizzato dopo il caricamento,
  che quindi avviene prima della Response).
- **Wrap-up Code Mappings** (oggetto unico per org): non si sovrascrivono, si **uniscono**. Si parte dalla mappatura del
  target e si applicano i flag dei Wrap-up Codes del sorgente presenti sul target (o portati nello stesso rilascio);
  le associazioni che esistono solo sul target restano, il Default Set resta quello del target. Se un Wrap-up Code
  della mappatura del sorgente non è sul target e non viene portato, la simulazione si ferma con l'elenco.
- **Messenger Deployment**: punta alla versione della Messenger Configuration creata nello stesso rilascio oppure all'ultima versione
  pubblicata della Messenger Configuration già presente sul target.

## Architettura

Documento architetturale completo: [doc/architettura.md](doc/architettura.md), anche in Word ([doc/architettura.docx](doc/architettura.docx), rigenerabile con `python3 scripts/build-doc-docx.py`).


```
apps/web   React + Vite + Ant Design + TanStack Query
apps/api   Fastify + TypeScript + Drizzle ORM (PostgreSQL)
           ├─ server  API REST: auth, ambienti, elenco oggetti, analisi dipendenze, job
           └─ worker  BullMQ (Redis): esegue i job di porting con Terraform (CX as Code)
```

- **Discovery e confronto** usano direttamente la Platform API (veloce, nessuno stato). L'albero è completo e
  ricorsivo: ogni oggetto trovato viene analizzato a sua volta, e se compare in più rami mostra ovunque tutte le sue
  dipendenze; il ramo si ferma solo in caso di dipendenza circolare:
  - flow → unione di due fonti: Architect *Dependency Tracking API* (`/api/v2/architect/dependencytracking/object`,
    affidabile solo se Genesys ha già calcolato le dipendenze) e gli ID degli oggetti trovati nella configurazione
    del flow (`/api/v2/flows/{id}/latestconfiguration`): data action, data table, code, altri flow, prompt, script…;
  - i riferimenti si riconoscono per ID (anche con prefisso, es. `custom_-_<guid>` delle data action) e per nome.
    Nei **flow** i riferimenti sono per nome: vale il nome esatto di qualunque tipo di oggetto (anche come chiave di
    un blocco, es. il nome della data action), i prompt nella forma `Prompt.<nome>`; le espressioni Architect
    (`Flow.`, `Task.`, `State.`…) sono ignorate. Nell'albero questi nodi hanno il tag "per nome".
    Flow omonimi di tipo diverso (es. Workflow e Secure Flow) restano distinti: l'omonimo trovato solo per nome è
    scartato se lo stesso nome è già stato trovato per ID, e nell'export si sceglie l'etichetta con il tipo (`WORKFLOW_<nome>`).
    Nomi con caratteri accentati (es. "Priorità") trovati nell'export comunque l'exporter trascriva il carattere.
    Negli **script** il nome vale solo se univoco e per data action, data table, flow, emergency group e schedule group;
  - nel porting i riferimenti per nome dei flow non vengono modificati: sul target si risolvono per nome,
    basta che gli oggetti esistano con lo stesso nome;
  - nell'albero l'icona `</>` accanto a flow e script apre la configurazione grezza letta da Genesys, utile per
    capire perché un riferimento non viene riconosciuto;
  - code → in-queue flow, whisper prompt, skill del bullseye, wrap-up code;
  - data action → integrazione; schedule group → schedule;
  - script agente → tutti gli ID presenti nel JSON dello script (data action, code, flow, wrap-up code…),
    riconosciuti confrontandoli con gli oggetti dell'org sorgente. Gli ID interni dello script (pagine, componenti,
    variabili, azioni) e l'ID dello script stesso non sono dipendenze e non vengono mai sostituiti.
  - Il match sul target è **per nome** (per i flow anche per tipo). Il confronto ignora ID, date,
    versioni e GUID, così i riferimenti contano per contenuto e non per ID.
- **Porting** delegato a CX as Code (provider `mypurecloud/genesyscloud`), sempre in due tempi:
  **simulazione (plan)** e poi **esecuzione di quel plan**. Non esiste un'esecuzione diretta.

  *Simulazione*
  1. `genesyscloud_tf_export` sul sorgente, solo per gli oggetti con azione *Porta*
     (`enable_dependency_resolution = false`: le dipendenze le decide l'utente);
  2. gli ID delle dipendenze *Usa quella del target* vengono rimappati sorgente → target nella configurazione esportata;
  3. gli ID scritti in chiaro nei file esportati (JSON degli script, YAML dei flow) vengono sostituiti
     con gli ID del target; per gli oggetti creati nello stesso porting si usa un segnaposto `{{gcp_N}}`
     riempito da Terraform tramite `substitutions`;
  4. l'ordine di creazione viene dall'albero delle dipendenze (`depends_on`): prima ciò che è usato, poi chi lo usa;
     un ciclo emerge già qui, non durante l'esecuzione;
  5. gli oggetti già presenti sul target vengono importati nello state (`terraform import`): sono aggiornati, non duplicati;
  6. `terraform plan -out`: il piano viene salvato. Cartella di lavoro completa (configurazione, file, state, piano,
     lock dei provider) e identità del target vengono salvate **cifrate nel database** insieme al plan.
     Un piano con cancellazioni o ricreazioni viene **bloccato** (ricreare un oggetto ne cambia l'ID).

  *Esecuzione del plan*
  1. il plan viene "consumato" in modo atomico: si esegue **una sola volta** (un indice univoco sul database lo garantisce
     anche con richieste simultanee); deve essere completato, non bloccato, non scaduto e, sui target protetti, approvato;
  2. il worker ricontrolla tutto, ricrea la cartella del plan e verifica che il target sia ancora lo stesso ambiente;
  3. **controllo di deriva**: il piano viene ricalcolato sul target e confrontato con quello salvato; se il target è cambiato
     dopo la simulazione non viene applicato nulla e va rifatta la simulazione;
  4. `terraform apply <piano salvato>`: viene applicato esattamente ciò che è stato simulato, senza riesportare dal sorgente;
  5. l'esito riporta le risorse effettivamente scritte (anche in caso di errore a metà); l'artefatto viene cancellato.

  Le cartelle di lavoro temporanee vengono cancellate a fine job; gli artefatti dei plan scaduti o eseguiti vengono
  eliminati automaticamente.

## Disaster Recovery da chiamata

Il DR si può avviare senza interfaccia, per esempio da una procedura di emergenza, con i token Genesys di una persona
che ha fatto login su entrambe le org. Non serve altra chiave: i token sono l'autenticazione.

1. Nel tab *Disaster Recovery* si sceglie cosa portare e si usa **Salva come profilo DR** (stesso nome = aggiornamento).
   L'elenco dei profili mostra la richiesta di esempio.
2. In *Ambienti*, sul target di DR, si abilita **Ambiente DR: esecuzione automatica**. Senza questo flag la chiamata viene
   rifiutata.
3. Avvio:
   ```bash
   curl -X POST https://<app>/api/dr/run -H 'Content-Type: application/json' \
     -d '{"profile":"dr-prod","sourceToken":"<token org sorgente>","targetToken":"<token org DR>"}'
   # 202 {"runId": "...", "status": "QUEUED"}
   curl https://<app>/api/dr/runs/<runId> -H 'Authorization: Bearer <uno dei due token>'
   # status: PLANNING | BLOCKED | NOT_APPLIED | APPLYING | SUCCEEDED | FAILED
   ```
   Risposta dello stato (esempio di esecuzione fallita):
   ```json
   {
     "runId": "6f1c2a9e-0d4b-4c1e-9a57-3b8e2f7d1c40",
     "status": "FAILED",
     "error": "Error: error updating queue Assistenza API Error: 400 - skill not found",
     "errors": [
       "Error: error updating queue Assistenza API Error: 400 - skill not found",
       "ERRORE: terraform apply terminato con codice 1"
     ],
     "plan": {
       "id": "6f1c2a9e-0d4b-4c1e-9a57-3b8e2f7d1c40",
       "status": "SUCCEEDED",
       "blockedReason": null,
       "summary": { "add": 12, "change": 30, "unchanged": 210, "warnings": [] },
       "objectsToPort": 42
     },
     "apply": { "id": "b2e47d10-5c3a-4f8e-8d21-9e6a0c4b7f12", "status": "FAILED", "finishedAt": "2026-12-10T11:58:03.000Z" }
   }
   ```
   `error` è il motivo principale (il primo errore di Terraform, altrimenti l'ultimo dell'app; per `BLOCKED` il motivo
   di blocco), `errors` tutte le righe di errore di simulazione ed esecuzione; con gli altri stati sono `null` e `[]`.

Controlli: ogni token deve appartenere all'org del suo ambiente (`users/me` confrontato con `organizations/me` letto con il
client dell'ambiente), i due token devono essere della stessa persona, valgono le regole di accesso del login
(`APP_ALLOWED_EMAILS`, `GENESYS_LOGIN_REQUIRED_ROLE`) e il permesso di esecuzione (`GENESYS_APPLY_ROLE` /
`APP_APPLY_EMAILS`) calcolati sui ruoli del target. Le letture usano i client degli ambienti (sola lettura); la scrittura
usa il token destinazione, cifrato sul job e cancellato appena usato. Le scelte sono le stesse proposte dall'interfaccia:
dipendenze presenti sul target usate, mancanti portate; le impostazioni del target di Queue e Campaign vengono riproposte
da quelle già presenti, e se non si possono determinare il DR si ferma con l'elenco (basta un primo porting dal tab).
Il plan risulta approvato da `DR automatico (<email>)`; restano attive le regole del piano (nessuna cancellazione né
ricreazione, controllo di deriva) e un plan bloccato non viene eseguito. Il token deve restare valido per tutta la durata
di simulazione ed esecuzione.

## Autorizzazioni e approvazione (4 occhi)

| Azione | Chi può farla |
|---|---|
| Analisi e simulazione | qualunque utente autenticato |
| Esecuzione di un plan | utenti con `GENESYS_APPLY_ROLE` o in `APP_APPLY_EMAILS` (se entrambi vuoti: tutti) |
| Approvazione | utenti con `GENESYS_APPROVER_ROLE` o in `APP_APPROVER_EMAILS` (se entrambi vuoti: tutti), **mai chi ha creato il plan** |

- Un ambiente con **Richiede approvazione** (pagina Ambienti, consigliato per la produzione) accetta solo plan approvati.
- I permessi sono letti dai ruoli Genesys al login: dopo una modifica dei ruoli serve uscire e rientrare.
- Un plan vale `PLAN_TTL_HOURS` ore (predefinito 24); può essere scartato da chi l'ha creato o da un approvatore.
- Lo storico registra chi ha simulato, chi ha approvato, chi ha eseguito e quali risorse sono state scritte.
- Un job interrotto da un riavvio viene chiuso come fallito e non viene mai ripreso in automatico.

## Login con Genesys Cloud

L'accesso all'app avviene con un account Genesys Cloud di un'org scelta come "org di login"
(di solito quella del team, oppure l'org di sviluppo del cliente). Nell'org di login creare un OAuth client:

- *Admin → Integrations → OAuth → Add Client*;
- **Grant Type: Code Authorization**;
- **Authorized redirect URI**: `APP_URL/api/auth/callback`
  (in locale `http://localhost:5173/api/auth/callback`, con Docker `http://localhost:8080/api/auth/callback`);
- nessun ruolo da assegnare: il client agisce con i permessi dell'utente e legge solo il suo profilo.

Nel `.env`: `GENESYS_LOGIN_REGION`, `GENESYS_LOGIN_CLIENT_ID`, `GENESYS_LOGIN_CLIENT_SECRET`.
Per limitare l'accesso (consigliato): `GENESYS_LOGIN_REQUIRED_ROLE` (nome di un ruolo Genesys, es. creare il ruolo
"Promote Users" e assegnarlo alle persone abilitate) e/o `APP_ALLOWED_EMAILS`.

Il login Genesys identifica chi usa l'app; le operazioni sugli ambienti usano invece gli OAuth client
Client Credentials configurati nella pagina Ambienti (sezione successiva). Lo storico dei job registra l'email dell'utente.

**Cambio di org e di regione.** L'intestazione mostra l'org in cui si è entrati (nome letto dal profilo, `/api/v2/users/me?expand=organization`, lo stesso dell'elenco Ambienti); cliccandola si apre l'elenco: l'org predefinita, tutti gli ambienti configurati (nome e regione) e *Altra org (regione)…* per entrare in un'org qualsiasi di una regione. Il client *Code Authorization* del `.env` vale in tutte le regioni, quindi non serve un client per org: per un ambiente il login va nella sua regione con `target` = ID dell'org (ingresso diretto tramite Authorized Organizations), per un'altra org con `prompt=login` Genesys chiede org e credenziali. La prima volta in un'org diversa da quella del client, un admin di quell'org può dover autorizzare l'applicazione. Un client di login proprio dell'ambiente (pagina Ambienti) è facoltativo, solo se l'org lo richiede. La pagina di login offre le stesse scelte e ricorda l'ultima usata; l'org predefinita compare con il suo nome dal primo login dopo l'avvio del server. Ruoli, abilitazione all'esecuzione e all'approvazione si leggono nell'org in cui si entra.

## Permessi degli OAuth client degli ambienti

Creare in ogni org un OAuth client *Client Credentials* con un ruolo dedicato:

- **Sorgente**: lettura su Architect (Flows, Dependency Tracking, User Prompts, Schedules), Process Automation (Triggers), Routing (Queues, ACD Skills,
  Wrap-up Codes, Languages), Integrations (Integrations e Data Actions), Outbound (Campaigns, Contact Lists, Rule Sets, ecc.),
  Web Deployments (Messenger Configurations e Deployments), Response Management (Libraries, Responses, Assets), più quanto richiesto da `tf_export`.
- **Target**: gli stessi permessi in lettura più la scrittura sugli stessi oggetti (add/edit/publish dei flow),
  e la lettura di Telephony (Sites, Edge Groups) e Routing Email (domini ed Email Routes) per le scelte sul target.

Il pulsante *Prova connessione* nella pagina Ambienti verifica le credenziali.

**Esecuzione con login personale.** Con l'opzione *Esecuzione con login personale* dell'ambiente (attiva di default), esecuzioni e ripristini verso quell'ambiente scrivono con l'utenza di chi esegue, non con il client dell'ambiente, che può quindi avere solo permessi di lettura (ruolo `cx-as-code-readonly`). Al clic su *Esegui il plan* l'app manda al login Genesys dell'org target (regione dell'ambiente, `target` = ID dell'org per entrare direttamente tramite Authorized Organizations) con il client di esecuzione: client di login dell'ambiente se configurato, altrimenti `GENESYS_EXEC_CLIENT_ID`/`GENESYS_EXEC_CLIENT_SECRET`, altrimenti il client di login del `.env`. Al ritorno (stesso redirect `APP_URL/api/auth/callback`) l'app verifica che il token sia dell'org target e della stessa persona della sessione, poi crea l'esecuzione con il token cifrato (`jobs.exec_token_encrypted`): il worker lo legge e lo cancella subito, usa il client dell'ambiente per init, controllo di deriva e stato precedente (sola lettura) e il token solo per `terraform apply` (`GENESYSCLOUD_ACCESS_TOKEN`). Senza token un ambiente con l'opzione attiva rifiuta l'esecuzione, sia nell'API sia nel worker. Requisiti: il client di esecuzione ha gli scope di scrittura delle aree portate e una durata del token sufficiente per l'esecuzione più lunga (il provider non rinnova il token); chi esegue ha nell'org target i ruoli per scrivere (es. `cx-as-code-full`). Nell'audit di Genesys le modifiche risultano fatte dalla persona.

Per attivarla: creare nell'org di login un client *Code Authorization* "genesys-cloud-promote-exec" con lo stesso redirect URI del login, gli scope di scrittura (Architect, Routing, Integrations, Outbound, Scripts, Response Management…, più `users:readonly` e `organization:readonly`) e *Token Duration* di almeno 2 ore; metterlo in `GENESYS_EXEC_CLIENT_ID`/`GENESYS_EXEC_CLIENT_SECRET`; assegnare `cx-as-code-full` a chi esegue e `cx-as-code-readonly` al client degli ambienti.

**Roles `cx-as-code-readonly` e `cx-as-code-full`.** Lo script `scripts/cx-as-code-roles.mjs` li crea (o aggiorna) in un'org leggendo il catalogo dei permessi dell'org (`/api/v2/authorization/permissions`, che dipende dalle licenze): il primo ha le sole azioni di lettura (`view`, `search`…) sui domain della configurazione, più `architect:jobExport:create`, che l'export di Terraform usa per esportare i Flows (non modifica nulla), il secondo tutte le azioni sugli stessi domain. Dati operativi esclusi da entrambi (registrazioni, valutazioni, conversazioni, schedule degli agenti). `cx-as-code-readonly` va all'OAuth client dell'app, `cx-as-code-full` alle persone che eseguono i rilasci; entrambi con tutte le divisioni. Uso: `node scripts/cx-as-code-roles.mjs --region <regione> --client-id <id> --client-secret <secret> [--dry-run] [--out ruoli.json]` (client con `authorization:role:view/add/edit`), oppure `--token <access token>` al posto di client ID e secret: il token di una persona entrata nell'org, anche tramite Authorized Organizations (es. copiato dall'API Explorer del Developer Center), così nelle org clienti non serve creare un client solo per lo script. Lo script mostra l'org prima di scrivere.

## Avvio in locale senza Docker (Windows, macOS, Linux)

Servono solo:
- **Node.js 22** (LTS);
- **Terraform** (un unico eseguibile da mettere nel PATH; serve solo per *Simula* ed *Esegui porting*).

```bash
git clone https://github.com/ilrandagio/genesys-cloud-promote.git
cd genesys-cloud-promote
npm install
npm run setup -- --region mypurecloud.de --client-id <id> --client-secret <secret>   # crea .env
npm run dev                              # avvia API e interfaccia insieme
```

Aprire http://localhost:5173 e premere **Accedi con Genesys Cloud**. Prima serve il client OAuth di login (vedi sopra).

**Porte in sviluppo.** `npm run dev` avvia l'interfaccia (Vite) su 5173, da aprire nel browser, e l'api su 3000; Vite inoltra all'api le richieste `/api`. Se la 3000 è occupata da un'altra applicazione: `API_PORT=3001` (o un'altra porta libera) nel `.env`, letto sia dall'api sia dal proxy di Vite. Con Docker l'api usa sempre la 3000 interna al container, qualunque sia `API_PORT`.

**Database.** Senza `DATABASE_URL` l'app usa un PostgreSQL integrato (PGlite) nella cartella `data/`: comodo per provare,
ma una chiusura brusca del processo può danneggiarlo (l'app chiude in modo ordinato con Ctrl+C, ma non se il processo
viene terminato forzatamente). **Per plan, approvazioni e storico che devono durare usare PostgreSQL**: su Windows si
installa gratuitamente senza Docker (installer ufficiale) e basta impostare
`DATABASE_URL=postgres://utente:password@localhost:5432/gcpromote` nel `.env`.

In questa modalità (nessun `DATABASE_URL` / `REDIS_URL` nel `.env`):
- il database è PostgreSQL integrato (PGlite), salvato nella cartella `data/`;
- i job di porting girano nello stesso processo dell'API, uno alla volta; un job in corso viene
  segnato come fallito se l'app viene riavviata.

Per cancellare tutti i dati locali basta eliminare la cartella `data/`.

## Avvio con Docker

```bash
cp .env.example .env      # compilare JWT_SECRET, ENCRYPTION_KEY e GENESYS_LOGIN_*, APP_URL=http://localhost:8080
docker compose up --build
```

UI su http://localhost:8080. Qui si usano PostgreSQL e Redis veri e il worker è un container separato.
Le migrazioni del DB partono da sole all'avvio dell'API.
I container ripartono da soli dopo un riavvio del server (`restart: unless-stopped`). Su un server:
`APP_URL` è l'indirizzo con cui gli utenti aprono l'app (con `https://` i cookie di sessione diventano `Secure`) e il
Redirect URI del client OAuth di login è `APP_URL/api/auth/callback`. Se la porta 8080 è occupata: `WEB_PORT=<porta>` nel `.env` (e `APP_URL` con la stessa porta). Per pubblicarla su un percorso di un altro server
(es. `https://server/promote` dietro un server Node/Koa già sulla 443): `BASE_PATH=/promote`, `WEB_BIND=127.0.0.1`,
`APP_URL=https://server/promote`; il server davanti inoltra `/promote/...` a `http://127.0.0.1:<WEB_PORT>` togliendo il
prefisso. Aggiornamento: `git pull && docker compose up -d --build`.
**Conservare `ENCRYPTION_KEY`**: senza, i client secret salvati non sono più decifrabili.

## Sviluppo

- `npm run dev:api`, `npm run dev:web`, `npm run dev:worker` (il worker serve solo con `REDIS_URL`).
- Il `.env` nella radice viene letto automaticamente dall'API.
- Modifiche allo schema DB: editare `apps/api/src/lib/schema.ts`, poi `npm run db:generate -w apps/api`.

## Limiti noti e prossimi passi

- **Login**: una sola org di login per istanza. Le operazioni sugli ambienti usano i client Client Credentials,
  non i permessi dell'utente loggato.
- **Tipi di oggetto**: per aggiungerne uno basta una voce in `genesys/catalog.ts` (endpoint e tipo Terraform)
  e, se ha dipendenze, un caso in `genesys/dependencies.ts`.
- **Dipendenze non gestite** (Users, Groups, Divisions, Data Tables, Bots…) sono mostrate in analisi ma non portate:
  vanno verificate a mano sul target.
- **Match per nome**: oggetti con lo stesso nome in Divisions diverse non sono distinti.
- **Ripristino**: non ricrea oggetti cancellati da un'esecuzione (oggi solo un ripristino cancella), lascia spente
  Campaigns e Sequences che prima erano attive e riporta gli oggetti allo stato precedente anche se modificati dopo.
  Disponibile per le esecuzioni fatte da questa versione in poi.
- **Data Tables**: di default viene portata la struttura; le righe solo se richiesto (vedi sopra).
- **Flow**: si porta l'ultima versione pubblicata; la Dependency Tracking API richiede che il flow sia pubblicato.
- Va validato su org reali il formato dell'export (nomi delle label, riferimenti tra risorse) con la versione
  del provider in uso: la selezione delle risorse è in `worker/exportConfig.ts`.
- Nessun ruolo applicativo: chiunque abbia accesso all'app può portare su qualunque target abilitato.
  Se serve, aggiungere un controllo (es. solo alcuni utenti verso PROD) in `routes/jobs.ts`.
