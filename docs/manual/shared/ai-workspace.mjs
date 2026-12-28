import {aiLabels} from '../../../src/desktop/ai-labels.js';
import {clientMessages} from '../../../src/desktop/mcp-clients.js';

const guides={
 en:[
  'In desktop settings, turn on local access. A program on this computer can immediately use the tools allowed below. Keep it off on a shared computer. Enter the URL in the external client if it cannot discover it. No individual registration is required.',
  'Start read-only. Ask first requests each change. Allow edits permits modeling and calculation but asks about sensitive actions. Full control permits automatic CAM edits. Check the active tab before granting access. Review undo and recent actions under sessions.',
  'The chat also works with the server off. Add a trusted program or model, test it and choose the default. A CLI may require its ACP adapter. Each agent can have a stricter limit. History stays in memory. Local models need a running endpoint. Never paste keys into a prompt.',
  'Create an 80 × 50 × 10 mm plate with a centered 40 × 22 mm pocket, R4, 4 mm deep. Add four Ø6 through holes 10 mm from each edge. Calculate roughing and drilling, then show the simulation.',
  'In SolidCraft, activate the document, finish editing and name the body. Ask the agent to link that specific body, then refresh it and review selections after a CAD change. Check the tool, origin, clamps, depths and simulation before local export.',
  'If the port is busy, change it and update the URL in the client. For a previous key-only setup, switch off and back on only if you accept local access without a key. Restart the client after configuration changes. A remote-only client cannot reach localhost.',
  'Optional connection helpers for existing clients. Use the executable with the STDIO argument if the client cannot use HTTP.'
 ],
 pt:[
  'Nas configurações do desktop, ative o acesso local. Qualquer programa deste computador já poderá usar as ferramentas permitidas abaixo. Deixe desativado em um computador compartilhado. Informe o endereço no cliente externo se ele não o descobrir. Não é preciso cadastrar cada cliente.',
  'Comece em somente leitura. Perguntar primeiro pede autorização a cada mudança. Permitir edições libera modelagem e cálculo, mas pede autorização para ações sensíveis. Controle completo automatiza as edições CAM. Confira a aba ativa. Em sessões, consulte as ações recentes e a opção de desfazer.',
  'O chat funciona com o servidor desligado. Adicione um programa ou modelo confiável, teste e escolha o padrão. Uma CLI pode precisar de um adaptador ACP. Cada agente pode ter um limite mais restrito. O histórico fica na memória. Modelos locais exigem o serviço em execução. Nunca cole chaves na conversa.',
  'Crie uma placa de 80 × 50 × 10 mm com bolsão central de 40 × 22 mm, R4 e profundidade de 4 mm. Faça quatro furos passantes Ø6 a 10 mm das bordas. Calcule o desbaste e a furação e mostre a simulação.',
  'No SolidCraft, ative o documento, termine a edição e nomeie o corpo. Peça ao agente para vincular esse corpo e atualizar o vínculo após uma alteração. Revise as seleções, a ferramenta, a origem, os fixadores, as profundidades e a simulação antes de exportar localmente.',
  'Se a porta estiver ocupada, troque-a e atualize o endereço no cliente. Em instalações anteriores que exigem chave, desligue e religue apenas se aceitar o acesso local sem chave. Reinicie o cliente após alterações. Um cliente somente remoto não alcança o endereço local.',
  'Assistentes opcionais para clientes existentes. Se o cliente exigir STDIO, indique o executável com o argumento abaixo.'
 ],
 es:[
  'En los ajustes de escritorio activa el acceso local. Todo programa del equipo podrá usar las herramientas permitidas. Déjalo apagado en un equipo compartido. Introduce la URL en el cliente si no la detecta. No hace falta registrar cada cliente.',
  'Empieza en solo lectura. Preguntar primero pide permiso para cada cambio. Permitir ediciones admite modelado y cálculo y consulta las acciones sensibles. El control completo automatiza las ediciones CAM. Comprueba la pestaña activa. Revisa las acciones y la opción de deshacer en sesiones.',
  'El chat funciona con el servidor apagado. Añade un programa de confianza o un modelo, pruébalo y elige el predeterminado. La CLI puede necesitar un adaptador ACP. Cada agente puede tener un límite más estricto. El historial queda en memoria. Inicia el servicio del modelo local. Nunca pegues claves en el chat.',
  'Crea una placa de 80 × 50 × 10 mm con un bolsillo centrado de 40 × 22 mm, R4 y 4 mm de profundidad. Añade cuatro agujeros pasantes Ø6 a 10 mm de los bordes. Calcula el desbaste y el taladrado y muestra la simulación.',
  'Activa el documento en SolidCraft, termina la edición y nombra el cuerpo. Pide vincular ese cuerpo y actualizarlo tras cada cambio. Revisa selecciones, herramienta, origen, fijaciones, profundidades y simulación antes de exportar localmente.',
  'Si el puerto está ocupado, cámbialo y actualiza la URL. En instalaciones antiguas con clave, desactiva y vuelve a activar solo si aceptas acceso local sin clave. Reinicia el cliente. Un cliente exclusivamente remoto no llega a localhost.',
  'Asistentes de conexión opcionales. Si el cliente exige STDIO, indica el ejecutable con el argumento siguiente.'
 ],
 de:[
  'Aktiviere den lokalen Zugriff in den Desktop-Einstellungen. Jedes Programm auf diesem Rechner kann dann die erlaubten Werkzeuge nutzen. Auf gemeinsam verwendeten PCs ausgeschaltet lassen. Falls nötig, trage die URL im Client ein. Eine Einzelregistrierung entfällt.',
  'Beginne mit Lesezugriff. Bei der ersten Stufe wird jede Änderung bestätigt. Die zweite erlaubt Bearbeiten und Berechnen und fragt bei sensiblen Aktionen nach. Vollzugriff automatisiert CAM-Änderungen. Prüfe den aktiven Tab. Die Sitzungen zeigen letzte Aktionen und die Rücknahme.',
  'Der Chat funktioniert auch bei ausgeschaltetem Server. Füge ein vertrauenswürdiges Programm oder Modell hinzu, teste es und wähle den Standard. Eine CLI braucht eventuell einen ACP-Adapter. Pro Agent sind strengere Rechte möglich. Der Verlauf bleibt im Speicher. Starte den lokalen Modelldienst. Keine Schlüssel im Chat eingeben.',
  'Erstelle eine Platte 80 × 50 × 10 mm mit mittiger Tasche 40 × 22 mm, R4, Tiefe 4 mm und vier Durchgangsbohrungen Ø6 mit 10 mm Randabstand. Berechne Schruppen und Bohren und zeige die Simulation.',
  'Aktiviere in SolidCraft das Dokument, beende die Bearbeitung und benenne den Körper. Lass diesen Körper verknüpfen und nach Änderungen aktualisieren. Prüfe Auswahl, Werkzeug, Nullpunkt, Spannmittel, Tiefen und Simulation vor dem lokalen Export.',
  'Ist der Port belegt, ändere ihn und die URL im Client. Bei vorheriger Schlüsselpflicht nur aus- und wieder einschalten, wenn schlüsselloser lokaler Zugriff gewünscht ist. Starte den Client neu. Ein reiner Cloud-Client erreicht localhost nicht.',
  'Optionale Verbindungshilfen. Für STDIO die Programmdatei mit folgendem Argument angeben.'
 ],
 fr:[
  'Activez l’accès local dans les paramètres de bureau. Tout programme de cet ordinateur pourra utiliser les outils autorisés. Laissez le serveur éteint sur un poste partagé. Indiquez l’URL au client si nécessaire. Aucune inscription individuelle.',
  'Commencez en lecture seule. Le premier niveau demande chaque modification. Le deuxième permet les modifications et les calculs mais demande les actions sensibles. Le contrôle complet automatise les modifications FAO. Vérifiez l’onglet actif. Consultez les actions et l’annulation dans les sessions.',
  'Le chat fonctionne aussi serveur arrêté. Ajoutez un programme fiable ou un modèle, testez-le et choisissez la valeur par défaut. Une CLI peut nécessiter un adaptateur ACP. Les droits de chaque agent peuvent être réduits. L’historique reste en mémoire. Démarrez le service du modèle local. Ne collez aucune clé dans le chat.',
  'Crée une plaque de 80 × 50 × 10 mm avec une poche centrale de 40 × 22 mm, R4, profonde de 4 mm et quatre trous traversants Ø6 à 10 mm des bords. Calcule l’ébauche et le perçage puis affiche la simulation.',
  'Dans SolidCraft, activez le document, terminez la modification et nommez le corps. Demandez de lier ce corps puis d’actualiser le lien après modification. Vérifiez les sélections, l’outil, l’origine, les brides, les profondeurs et la simulation avant l’export local.',
  'Si le port est occupé, changez-le et actualisez l’URL. Avec une ancienne clé, désactivez puis réactivez uniquement si vous acceptez l’accès local sans clé. Redémarrez le client. Un client exclusivement distant ne peut pas atteindre localhost.',
  'Assistants de connexion facultatifs. Pour STDIO, indiquez le fichier exécutable avec cet argument.'
 ],
 it:[
  'Attiva l’accesso locale nelle impostazioni desktop. Tutti i programmi sul computer possono usare gli strumenti consentiti. Lascialo spento su un computer condiviso. Inserisci l’URL nel client se necessario. Non occorre registrare ogni client.',
  'Inizia in sola lettura. Il primo livello chiede conferma per ogni modifica. Il secondo permette modifica e calcolo ma chiede conferma per le azioni sensibili. Il controllo completo automatizza le modifiche CAM. Verifica la scheda attiva. Nelle sessioni trovi azioni recenti e annullamento.',
  'La chat funziona anche con il server spento. Aggiungi un programma affidabile o un modello, provalo e scegli il predefinito. Una CLI può richiedere un adattatore ACP. Ogni agente può avere limiti più restrittivi. La cronologia resta in memoria. Avvia il servizio dei modelli locali. Non incollare chiavi nella chat.',
  'Crea una piastra di 80 × 50 × 10 mm con tasca centrale di 40 × 22 mm, R4, profonda 4 mm e quattro fori passanti Ø6 a 10 mm dai bordi. Calcola sgrossatura e foratura e mostra la simulazione.',
  'Attiva il documento in SolidCraft, termina la modifica e assegna un nome al corpo. Chiedi di collegare quel corpo e di aggiornare il collegamento dopo le modifiche. Verifica selezioni, utensile, origine, staffe, profondità e simulazione prima di esportare localmente.',
  'Se la porta è occupata, cambiala e aggiorna l’URL nel client. Se prima era richiesta una chiave, disattiva e riattiva solo se accetti l’accesso locale senza chiave. Riavvia il client. I client solo remoti non raggiungono localhost.',
  'Procedure facoltative per i client. Per STDIO indica l’eseguibile con il seguente argomento.'
 ],
 tr:[
  'Masaüstü ayarlarında yerel erişimi açın. Bu bilgisayardaki her program izin verilen araçları kullanabilir. Ortak bilgisayarlarda kapalı bırakın. İstemci adresi bulamazsa URL’yi girin. Ayrı kayıt gerekmez.',
  'Salt okuma ile başlayın. İlk düzey her değişikliği sorar. İkincisi düzenleme ve hesaplamaya izin verir, hassas işlemleri sorar. Tam denetim CAM düzenlemelerini otomatikleştirir. Etkin sekmeyi kontrol edin. Oturumlardan son işlemleri ve geri alma seçeneğini inceleyin.',
  'Sohbet sunucu kapalıyken de çalışır. Güvenilir bir program veya model ekleyin, sınayın ve varsayılanı seçin. CLI için ACP bağdaştırıcısı gerekebilir. Her aracının yetkileri daha fazla kısıtlanabilir. Geçmiş bellekte tutulur. Yerel model hizmetini başlatın. Sohbete anahtar yapıştırmayın.',
  '80 × 50 × 10 mm plaka oluştur. Ortasına 40 × 22 mm, R4, 4 mm derinliğinde cep aç. Kenarlardan 10 mm uzaklıkta dört Ø6 boydan boya delik ekle. Kaba işleme ve delmeyi hesapla ve simülasyonu göster.',
  'SolidCraft’ta belgeyi etkinleştirin, düzenlemeyi bitirip gövdeyi adlandırın. Bu gövdenin bağlanmasını ve değişiklikten sonra güncellenmesini isteyin. Yerel dışa aktarmadan önce seçimleri, takımı, sıfırı, bağlamayı, derinlikleri ve simülasyonu kontrol edin.',
  'Bağlantı noktası kullanımda ise değiştirip istemcide URL’yi güncelleyin. Önceden anahtar gerekiyorsa yalnızca anahtarsız yerel erişimi kabul ediyorsanız kapatıp açın. İstemciyi yeniden başlatın. Yalnızca uzak istemciler localhost adresine erişemez.',
  'İsteğe bağlı bağlantı yardımcıları. STDIO için çalıştırılabilir dosyayı şu bağımsız değişkenle belirtin.'
 ],
 pl:[
  'W ustawieniach aplikacji komputerowej włącz dostęp lokalny. Każdy program na tym komputerze może użyć dozwolonych narzędzi. Na współdzielonym komputerze pozostaw serwer wyłączony. Jeśli klient nie wykrywa serwera, wpisz adres URL. Nie trzeba rejestrować każdego klienta.',
  'Zacznij od trybu tylko do odczytu. Pierwszy poziom pyta o każdą zmianę. Drugi pozwala edytować i obliczać, ale pyta o poufne działania. Pełna kontrola automatyzuje edycje CAM. Sprawdź aktywną kartę. W sesjach znajdziesz ostatnie działania i cofanie.',
  'Czat działa również przy wyłączonym serwerze. Dodaj zaufany program lub model, przetestuj i ustaw domyślny. CLI może wymagać adaptera ACP. Każdy agent może mieć węższe uprawnienia. Historia pozostaje w pamięci. Uruchom usługę lokalnego modelu. Nie wklejaj kluczy do czatu.',
  'Utwórz płytę 80 × 50 × 10 mm z centralną kieszenią 40 × 22 mm, R4, głębokość 4 mm i czterema otworami przelotowymi Ø6 w odległości 10 mm od krawędzi. Oblicz obróbkę zgrubną i wiercenie, a potem pokaż symulację.',
  'W SolidCraft aktywuj dokument, zakończ edycję i nazwij bryłę. Poproś o powiązanie tej bryły i aktualizację po zmianie. Przed lokalnym eksportem sprawdź wybór, narzędzie, punkt zerowy, mocowania, głębokości i symulację.',
  'Gdy port jest zajęty, zmień go i zaktualizuj URL klienta. W starszej konfiguracji z kluczem wyłącz i włącz serwer ponownie tylko po zaakceptowaniu dostępu lokalnego bez klucza. Uruchom klienta ponownie. Klient zdalny nie może połączyć się z localhost.',
  'Opcjonalne narzędzia konfiguracji. Dla STDIO podaj plik wykonywalny z poniższym argumentem.'
 ]
};

const setupNotes={
 en:'After installing the ACP adapter, return to the chat or refresh the list. Select Claude Code and send a message to start the session. For fixtures use the oriented model in mm, XY at the center and Z at the bottom relative to the model top. Measure the holder, shank and tool stickout. Recalculate and check clearances. Only you choose the .ofcam file.',
 pt:'Depois de instalar o adaptador ACP, volte ao chat ou atualize a lista. Selecione Claude Code e envie uma mensagem para iniciar a sessão. Para fixadores, use o modelo orientado em mm, XY no centro e Z na base em relação ao topo do modelo. Meça o porta-ferramenta, a haste e o comprimento livre. Recalcule e confira as folgas. Só você escolhe o arquivo .ofcam.',
 es:'Tras instalar el adaptador ACP, vuelve al chat o actualiza la lista. Selecciona Claude Code y envía un mensaje para iniciar la sesión. Para las sujeciones usa el modelo orientado en mm, XY en el centro y Z en la base respecto a la cara superior del modelo. Mide el portaherramientas, el mango y el voladizo. Recalcula y revisa las holguras. Solo tú eliges el archivo .ofcam.',
 de:'Nach der Installation des ACP-Adapters zum Chat zurückkehren oder die Liste aktualisieren. Claude Code wählen und zum Start eine Nachricht senden. Spannmittel in mm am ausgerichteten Modell angeben, XY in der Mitte und Z an der Unterseite relativ zur Modelloberseite. Halter, Schaft und Auskraglänge messen. Neu berechnen und Freiraum prüfen. Nur Sie wählen die .ofcam-Datei.',
 fr:'Après installation de l’adaptateur ACP, revenez au chat ou actualisez la liste. Choisissez Claude Code et envoyez un message pour démarrer. Pour les brides, utilisez le modèle orienté en mm, XY au centre et Z à la base par rapport au dessus du modèle. Mesurez le porte-outil, la queue et le porte-à-faux. Recalculez et vérifiez les dégagements. Vous seul choisissez le fichier .ofcam.',
 it:'Dopo aver installato l’adattatore ACP, torna alla chat o aggiorna l’elenco. Seleziona Claude Code e invia un messaggio per avviare la sessione. Per i fissaggi usa il modello orientato in mm, XY al centro e Z alla base rispetto alla sommità del modello. Misura il portautensile, il gambo e la sporgenza. Ricalcola e verifica le distanze di sicurezza. Solo tu scegli il file .ofcam.',
 tr:'ACP bağdaştırıcısını kurduktan sonra sohbete dönün veya listeyi yenileyin. Claude Code’u seçip oturumu başlatmak için bir mesaj gönderin. Bağlama elemanlarında yönlendirilmiş modeli ve mm birimini kullanın. XY merkezde, Z ise modelin üstüne göre tabandadır. Takım tutucuyu, sapı ve çıkma boyunu ölçün. Yeniden hesaplayıp boşlukları kontrol edin. .ofcam dosyasını yalnızca siz seçersiniz.',
 pl:'Po zainstalowaniu adaptera ACP wróć do czatu lub odśwież listę. Wybierz Claude Code i wyślij wiadomość, aby rozpocząć sesję. Dla mocowań podaj wymiary w mm względem ustawionego modelu, XY w środku i Z u podstawy względem góry modelu. Zmierz oprawkę, chwyt i wysięg narzędzia. Przelicz ścieżki i sprawdź odstępy. Tylko Ty wybierasz plik .ofcam.'
};
export const aiCaptions=Object.fromEntries(Object.keys(guides).map(lang=>{
 const w=aiLabels(lang);
 return [lang,[w.tab,w.permissions,w.agents].join(' · ')];
}));

// Retain localized deep links, project instructions, contracts and the draft workflow.
export function aiWorkspace(language,html){
 const w=aiLabels(language),c=clientMessages[language];
 const [start,permissions,agents,prompt,solidcraft,trouble,helpers]=guides[language];
 const heading=id=>'<h2 id="mcp-desktop-'+id+'">';
 const config=JSON.stringify({mcpServers:{'oficina-cam':{type:'http',url:'http://127.0.0.1:49731/mcp'}}},null,2);
 const setup=[
  heading('ativar')+w.tab+' · '+w.enable+'</h2>',
  '<p>'+start+'</p>{{screenshot:ai-workspace}}',
  heading('controles')+w.permissions+'</h2>',
  '<p><strong>'+[w.read,w.askTitle,w.editTitle,w.fullTitle].join(' · ')+'</strong></p><p>'+permissions+'</p>',
  '<p>'+w.scope+'</p><p><strong>'+w.compact+'</strong> · '+w.compactHint+'</p>',
  heading('configuracao')+'Streamable HTTP · 127.0.0.1</h2>',
  '<pre><code>'+config+'</code></pre>',
  '<p>'+w.advanced+' → '+[c.manual,c.connect,c.connected,c.disconnect].join(' · ')+'</p>',
  '<p>'+helpers+' <code>--mcp-bridge</code></p>',
  '<p>Codex · Claude Code · Claude Desktop · Cursor · VS Code · Windsurf · Zed · OpenCode · Gemini CLI · GitHub Copilot CLI · Muse Code · AtomCode</p>',
  '<p>'+setupNotes[language]+'</p>',
  '<blockquote>'+prompt+'</blockquote>',
  '<p><code>get_capabilities</code> {} → <code>create_project</code> → <code>receive_model</code> (STEP, STL, DXF, SVG, blank) → <code>list_machining_features</code> → <code>update_setup</code> → <code>update_workholding</code> → <code>get_libraries</code> → <code>add_operation</code> (<code>contours2d</code>, <code>adaptive2d</code>, <code>drill</code>) → <code>calculate_operations</code> → <code>get_job</code> → <code>check_machining</code> → <code>show_simulation</code> → <code>close_simulation</code> → <code>save_project_as</code></p>',
  '<p>'+solidcraft+'</p><p><code>list_cad_bodies</code> → <code>link_cad_body</code></p>'
 ].join('\n');
 const chat='<p><strong>'+[w.agents,w.add,w.test,w.history].join(' · ')+'</strong></p><p>'+agents+'</p>'+
  '<p>ACP · Gemini CLI · Google Gemini · DeepSeek · OpenRouter · Ollama · LM Studio</p>';
 const first=html.indexOf(heading('ativar')),last=html.indexOf(heading('projetos'));
 if(first<0||last<=first)throw Error('Missing MCP guide anchors '+language);
 const guide=html.slice(0,first)+chat+setup+html.slice(last);
 return guide.replace(/(<h2 id="mcp-desktop-problemas">.*?<\/h2>)[\s\S]*?(?=<p>|$)/,(_,title)=>title+'<p>'+trouble+'</p>')
  .replace(/(<text[^>]*>)[^<]*\+[^<]*(<\/text>)/,(_,a,b)=>a+w.permissions+b);
}
