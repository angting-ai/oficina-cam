// A project keeps the lock. The drawing belongs to the current calculation.
const notes={
 pt:[
  'Se a verificação final detectar uma colisão ou invasão de folga, o percurso fica disponível apenas para inspeção. O trecho afetado aparece em vermelho. O aviso identifica o componente da ferramenta e o obstáculo. Em uma montagem interrompida, pode aparecer somente o trecho atingido.',
  'A operação bloqueada não gera G-code nem fornece estoque para outras operações. Corrija a montagem e recalcule. Ao reabrir o projeto, recalcule para atualizar a marca. O bloqueio independe da reprodução da simulação. Se não houver percurso válido, o cálculo é interrompido.'
 ],
 en:[
  'If the final check detects a collision or clearance violation, the path is available for inspection only. The affected segment is red. The alert identifies the tool component and obstacle. If a multi-part calculation stops early, only the affected segment may be shown.',
  'A blocked operation cannot generate G-code or supply stock to other operations. Correct the setup and recalculate. After reopening, recalculate to refresh the marker. The block applies even if you skip simulation. Planning still stops when no valid path exists.'
 ],
 es:[
  'Si la comprobación final detecta una colisión o una invasión de la holgura, la trayectoria queda disponible solo para inspección. El tramo afectado aparece en rojo. La alerta indica el componente de la herramienta y el obstáculo. En un montaje interrumpido puede verse solo el tramo afectado.',
  'La operación bloqueada no genera G-code ni aporta material a otras operaciones. Corrija el montaje y vuelva a calcular. Al reabrir el proyecto, recalcule para actualizar la marca. El bloqueo se aplica incluso sin simulación. Sin trayectoria válida, el cálculo se detiene.'
 ],
 de:[
  'Erkennt die Endprüfung eine Kollision oder eine Unterschreitung des Sicherheitsabstands, dient die Bahn nur der Prüfung. Das betroffene Segment ist rot. Der Hinweis nennt Werkzeugteil und Hindernis. Bei einem Abbruch mit mehreren Teilen ist eventuell nur das betroffene Segment sichtbar.',
  'Eine gesperrte Operation erzeugt keinen G-Code und liefert kein Restmaterial. Aufspannung korrigieren und neu berechnen. Nach dem Öffnen die Markierung durch Neuberechnung aktualisieren. Die Sperre gilt auch ohne Simulation. Fehlt eine gültige Bahn, stoppt die Berechnung.'
 ],
 it:[
  'Se il controllo finale rileva una collisione o una violazione della distanza di sicurezza, il percorso è disponibile solo per ispezione. Il tratto interessato è rosso. Il messaggio indica componente e ostacolo. In un assieme interrotto può apparire solo il tratto interessato.',
  'L’operazione bloccata non genera G-code né fornisce materiale residuo. Correggere il fissaggio e ricalcolare. Alla riapertura, ricalcolare per aggiornare il segno. Il blocco vale anche senza simulazione. In assenza di un percorso valido il calcolo si arresta.'
 ],
 fr:[
  'Si le contrôle final détecte une collision ou une distance de sécurité insuffisante, le parcours est réservé à l’inspection. Le segment concerné apparaît en rouge. L’alerte identifie le composant et l’obstacle. Si le calcul de plusieurs pièces est interrompu, seul le segment en cause peut être visible.',
  'L’opération bloquée ne génère aucun G-code et ne fournit pas de brut résiduel. Corrigez le montage et recalculez. À la réouverture, recalculez pour actualiser le repère. Le blocage s’applique même sans simulation. Sans parcours valide, le calcul s’arrête.'
 ],
 tr:[
  'Son denetimde çarpışma veya güvenlik mesafesi ihlali algılanırsa takım yolu yalnızca inceleme için gösterilir. Etkilenen bölüm kırmızıdır. Uyarı, takım bileşenini ve engeli belirtir. Çok parçalı hesaplama kesilirse yalnızca etkilenen bölüm görünebilir.',
  'Engellenen işlem G kodu üretemez ve diğer işlemler için kalan malzeme sağlayamaz. Bağlamayı düzeltip yeniden hesaplayın. Projeyi açtıktan sonra işareti güncellemek için yeniden hesaplayın. Simülasyon çalışmasa da engel geçerlidir. Geçerli yol yoksa hesaplama durur.'
 ],
 pl:[
  'Jeśli kontrola końcowa wykryje kolizję lub naruszenie odstępu, ścieżka służy tylko do sprawdzenia. Zagrożony odcinek jest czerwony. Komunikat wskazuje część narzędzia i przeszkodę. Po przerwaniu obliczeń dla wielu części może być widoczny tylko ten odcinek.',
  'Zablokowana operacja nie generuje kodu G ani nie dostarcza materiału resztkowego. Popraw mocowanie i przelicz operację. Po ponownym otwarciu przelicz, aby odświeżyć znacznik. Blokada działa także bez symulacji. Brak prawidłowej ścieżki zatrzymuje obliczenia.'
 ]
};
export function inspectionNote(language){
 return notes[language].map(text=>'<p>'+text+'</p>').join('');
}
