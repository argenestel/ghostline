#[test]
fn sdk_fixture_boots() {
    let fixture = phoenix_rise_litesvm_test::default_sdk_localnet_fixture().unwrap();
    let paths = phoenix_rise_litesvm_test::find_sdk_localnet_program_paths().expect("Phoenix fixture binaries required");
    let mut vm = phoenix_rise_litesvm_test::SdkLocalnetContext::new(fixture, paths);
    vm.execute_setup();
}
