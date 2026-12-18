# Modèles embarqués

## uvr-mdx-inst-hq4.onnx

Séparation voix / instru du karaoké SIMBA.

- **Modèle d'origine** : `UVR-MDX-NET-Inst_HQ_4.onnx`, du projet [Ultimate Vocal Remover](https://github.com/Anjok07/ultimatevocalremovergui) (Anjok07 et aufr33). Architecture MDX-Net de kuielab (Woosung Choi). Licence MIT.
- **Fichier source** : release `all_public_uvr_models` (https://github.com/TRvlvr/model_repo), via le miroir https://huggingface.co/aaatmy/uvr-mdx-net-onnx.
- **Modifications** (le réseau et ses poids sont inchangés) :
  - la durée de bloc (4e dimension de l'entrée et de la sortie) est rendue libre, ce qui permet des blocs de 64 trames et donc moins de mémoire ;
  - les poids sont stockés en demi-précision et remis en précision complète au chargement (nœuds `Cast`). Le résultat est identique à la mesure : écart inférieur à −90 dB.
- **Paramètres** : n_fft 5120, pas 1024, 2560 bandes, entrée `[1, 4, 2560, T]` (réel/imaginaire × gauche/droite), stéréo 44,1 kHz.
