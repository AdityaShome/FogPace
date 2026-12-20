# Used by `sam build` for the CoreLayer: copy the package into the layer's python/ dir.
build-CoreLayer:
	mkdir -p "$(ARTIFACTS_DIR)/python"
	cp -r fogpace_core "$(ARTIFACTS_DIR)/python/"
	find "$(ARTIFACTS_DIR)/python" -name "__pycache__" -type d -exec rm -rf {} +
