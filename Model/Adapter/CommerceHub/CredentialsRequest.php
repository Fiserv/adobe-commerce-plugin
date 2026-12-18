<?php
namespace Fiserv\Payments\Model\Adapter\CommerceHub;
use Fiserv\Payments\Gateway\Config\CommerceHub\Config;
use Fiserv\Payments\Model\Source\CommerceHub\ApiEnvironment;
use Fiserv\Payments\Model\Adapter\CommerceHub\ChHttpAdapter;
use Magento\Store\Model\StoreManagerInterface;
use Fiserv\Payments\Logger\MultiLevelLogger;
use Fiserv\Payments\Model\System\Utils\VaultPaymentTokenUtils;
use Fiserv\Payments\Lib\CommerceHub\Model\DynamicDescriptors;
use Fiserv\Payments\Lib\CommerceHub\Model\Address;
use Magento\Framework\App\Config\ScopeConfigInterface;
use Magento\Store\Model\ScopeInterface;
class CredentialsRequest
{
    // Commercehub Sessions Request Keys
	const CREDENTIALS_ENDPOINT = 'v1/sessions/create';
	const KEY_SESSION = 'session';
    const INTENT_AUTHORIZE = 'AUTHORIZE';
    const INTENT_TOKENIZE = 'TOKENIZE';
    const INTENT_CAPTURE = 'CAPTURE';
    const INTENT_INITIATOR_MERCHANT = 'MERCHANT';
    const CHECKOUT_TYPE_SDK = 'SDK';
    const KEY_SDK_DATA = 'sdkData';
	// CommerceHub Credentials Request Keys
	const KEY_DOMAINS = 'domains';
	const KEY_URL = 'url';
	const KEY_MERCHANT_DETAILS = 'merchantDetails';
	const KEY_MERCHANT_ID = 'merchantId';
	const KEY_KEY_ID = 'keyId';
	const KEY_CUSTOMER = "customer";
	const KEY_CUSTOMER_ID_COMMERCEHUB = "id";
	const KEY_CUSTOMER_ID_PAYPAL = "providerCustomerId";
	const KEY_AMOUNT = "amount";
	const KEY_BILLING_ADDRESS = "billingAddress";
	const KEY_SHIPPING_ADDRESS = "shippingAddress";
	const KEY_3DS = "threeDSecure";
	const KEY_PAYMENT_TOKEN = "paymentToken";
	const KEY_SOURCE = "source";
	const PAYMENT_TOKEN_SOURCE_TYPE = "PaymentToken";
	const KEY_CHECKOUT_INTERACTIONS = 'checkoutInteractions';
	const KEY_TRANSACTION_DETAILS = "transactionDetails";
	const KEY_AUTHENTICATION_3DS = "authentication3DS";
	const KEY_ADDITIONAL_DATA_COMMON = "additionalDataCommon";
	const KEY_ADDITIONAL_DATA = "additionalData";
	const KEY_ECOM_URL = "ecomUrl";
	const KEY_PROVIDER_CREDENTIALS = "providerCredentials";
	const KEY_API_KEY = "apiKey";
	const KEY_API_SECRET = "apiSecret";
	const KEY_TERMINAL_ID = "terminalId";
    const KEY_ORDER_DATA = 'orderData';
    const KEY_DYNAMIC_DESCRIPTORS = 'dynamicDescriptors';
    const KEY_MERCHANT_NAME = 'merchantName';
    const KEY_COUNTRY = 'country';
    const KEY_SUB_MERCHANT_ID = 'subMerchantId';
	const CODE_PAYMENT_METHOD_COMMERCEHUB = "fiserv_commercehub";
	const CODE_PAYMENT_METHOD_PAYPAL = "fiserv_paypal";
	const CODE_PAYMENT_METHOD_GOOGLEPAY = "fiserv_googlepay";
	const CODE_PAYMENT_METHOD_SAMSUNG_PAY = "fiserv_samsung_pay";
	const SUB_MERCHANT_ID_PAYMENT_CODES = [self::CODE_PAYMENT_METHOD_GOOGLEPAY, self::CODE_PAYMENT_METHOD_SAMSUNG_PAY];
	// CommerceHub Credentials Response Keys
	const KEY_SYMMETRIC_ENCRYPTION_ALGO = 'symmetricEncryptionAlgorithm';
	const KEY_ACCESS_TOKEN = 'accessToken';
	const KEY_SESSION_ID = 'sessionId';
	const KEY_PUBLIC_KEY = 'publicKey';
	// Session data keys consumed/derived by this request builder
	const KEY_PAYMENT_CODE = 'paymentCode';
	const KEY_IS_TOKENIZATION = 'isTokenization';
	const KEY_INTENT = 'intent';
	/**
	 * @var MultiLevelLogger
	 */
	private $logger;
	/**
	 * @var Config
	 */
	private $chConfig;
	private $vaultUtils;
	/**
	 * @ChHttpAdapter
	 */
	private $httpAdapter;
	/**
	 * @StoreManagerInterface
	 */
	private $storeManager;
	/**
	 * @var ScopeConfigInterface
	 */
	private $scopeConfig;
	/**
	 * Constructor
	 *
	 * @param Config $config
	 * @param ChHttpAdapter $chHttpAdapter
	 * @param StoreManagerInterface $storeManager
	 * @param MultiLevelLogger $logger
	 * @param VaultPaymentTokenUtils $vaultUtils
	 * @param ScopeConfigInterface $scopeConfig
	 */
	public function __construct(
		Config $config,
		ChHttpAdapter $chHttpAdapter,
		StoreManagerInterface $storeManager,
		MultiLevelLogger $logger,
		VaultPaymentTokenUtils $vaultUtils,
		ScopeConfigInterface $scopeConfig
	) {
		$this->chConfig = $config;
		$this->storeManager = $storeManager;
		$this->logger = $logger;
		$this->vaultUtils = $vaultUtils;
		$this->httpAdapter = $chHttpAdapter;
		$this->scopeConfig = $scopeConfig;
	}
	/**
	 * Retrieve assoc array of CredentialsRequest info
	 * Determines the session intent  from the raw session payload, then builds and sends thesessions/create request.
	 * @param array $sessionData
	 * @return array
	 */
	public function requestCredentials(array $sessionData) {
		$this->logger->logInfo(1, "Initiating Credentials Request");
		$intent = $this->determineIntent($sessionData);
		$subMerchantId = $this->getSubMerchantId((string) ($sessionData[self::KEY_PAYMENT_CODE] ?? ''));
		unset($sessionData[self::KEY_PAYMENT_CODE], $sessionData[self::KEY_IS_TOKENIZATION]);
		$sessionData[self::KEY_SESSION][self::KEY_INTENT] = $intent;
		$data = $this->getCredentialsPayload($this->getMerchantId(), $sessionData, $subMerchantId);
		$this->logger->logDebug(3, "Credentials Request Payload\n" . json_encode($data, JSON_PRETTY_PRINT));
		$chResponse = $this->httpAdapter->sendRequest($data, self::CREDENTIALS_ENDPOINT);
		$result = $this->parseChCredentialsResponse($chResponse);
		return $result;
	}
	/**
	 * Route 1: Tokenization request
	 * Route 2: Primary transaction - Auth or Sale
	 */
	private function determineIntent(array $sessionData): string {
		$paymentCode = $sessionData[self::KEY_PAYMENT_CODE] ?? '';
		$isTokenization = !empty($sessionData[self::KEY_IS_TOKENIZATION]);
		return $isTokenization
			? self::INTENT_TOKENIZE
			: $this->getPrimaryTransactionIntent((string) $paymentCode);
	}
	/**
	 * Derive the primary-transaction intent from the admin panel store configuration.
	 * Returns INTENT_CAPTURE when payment_action is authorize_capture (sale), otherwise INTENT_AUTHORIZE.
	 */
	private function getPrimaryTransactionIntent(string $paymentCode): string {
		if (!$paymentCode) {
			return self::INTENT_AUTHORIZE;
		}
		$paymentAction = (string) $this->scopeConfig->getValue(
			'payment/' . $paymentCode . '/payment_action',
			ScopeInterface::SCOPE_STORE
		);
		return strtolower($paymentAction) === 'authorize_capture'
			? self::INTENT_CAPTURE
			: self::INTENT_AUTHORIZE;
	}
	/**
	 * Admin-configured sub-merchant ID for the payment method
	 * Only Google Pay and Samsung Pay atm as of 12/11/26 - Further docs are required
	 */
	private function getSubMerchantId(string $paymentCode): string {
		if (!in_array($paymentCode, self::SUB_MERCHANT_ID_PAYMENT_CODES, true)) {
			return '';
		}
		return trim((string) $this->scopeConfig->getValue(
			'payment/' . $paymentCode . '/sub_merchant_id',
			ScopeInterface::SCOPE_STORE
		));
	}
	private function parseChCredentialsResponse($chResponse) {
	    $statusCode = $chResponse->getStatusCode();
        $body = $chResponse->getBody();
        $bodyArray = json_decode($body, true) ?: [];
        $this->logger->logDebug(3, "Credentials Response Status: " . $statusCode);
        $this->logger->logDebug(3, "Credentials Response Body:\n" . json_encode($bodyArray, JSON_PRETTY_PRINT));
        if ($statusCode < 200 || $statusCode >= 300) {
            $this->logger->logError(1, "sessions/create request failure");
            $this->logger->logError(2, 'CommerceHub sessions/create HTTP error code: ' . $statusCode);
            $this->logger->logError(2, 'CommerceHub sessions/create body: ' . json_encode($bodyArray));
            throw new \Exception('CommerceHub sessions/create HTTP error code: ' . $statusCode, 1);
        }
        $data = [
            self::KEY_SESSION_ID => $bodyArray[self::KEY_SESSION][self::KEY_SESSION_ID],
            self::KEY_SDK_DATA   => $bodyArray[self::KEY_CHECKOUT_INTERACTIONS][self::KEY_SDK_DATA],
        ];
        $this->logger->logInfo(1, "sessions/create request success");
        return $data;
    }
	/**
	* Build the request body for POST /ch/v1/sessions/create.
    */
	private function getCredentialsPayload($merchantId, $sessionData, $subMerchantId = '') {
		$intent = $sessionData[self::KEY_SESSION]['intent'] ?? self::INTENT_AUTHORIZE;
        $payload = [
            self::KEY_MERCHANT_DETAILS => [
                self::KEY_MERCHANT_ID => $merchantId, self::KEY_TERMINAL_ID => $this->chConfig->getTerminalId(),],
                self::KEY_SESSION => ['intent' => $intent, 'intentInitiator' => self::INTENT_INITIATOR_MERCHANT,],
                self::KEY_CHECKOUT_INTERACTIONS => ['checkoutType' => self::CHECKOUT_TYPE_SDK, 'expiresInMinutes' => $this->chConfig->getCheckoutInteractionsExpiresInMinutes(),],
            ];
            if (isset($sessionData[self::KEY_AMOUNT])) {
                $payload[self::KEY_AMOUNT] = $sessionData[self::KEY_AMOUNT];
            }
            // orderData and shippingAddress are required by Affirm BNPL sessions/data-capture
            if (isset($sessionData[self::KEY_ORDER_DATA])) {
                $payload[self::KEY_ORDER_DATA] = $sessionData[self::KEY_ORDER_DATA];
            }
            if (isset($sessionData[self::KEY_SHIPPING_ADDRESS])) {
                $payload[self::KEY_SHIPPING_ADDRESS] = $sessionData[self::KEY_SHIPPING_ADDRESS];
            }
            // billingAddress and customer needed for 3DS transactions
            if (!empty($sessionData[self::KEY_BILLING_ADDRESS])) {
                $payload[self::KEY_BILLING_ADDRESS] = $sessionData[self::KEY_BILLING_ADDRESS];
            }
            $customer = $this->buildCustomer($sessionData[self::KEY_CUSTOMER] ?? []);
            if (!empty($customer)) {
                $payload[self::KEY_CUSTOMER] = $customer;
            }
            // stored card for 3DS on a vault checkout: the session must carry the token that is charged
            if (!empty($sessionData[self::KEY_PAYMENT_TOKEN])) {
                $payload[self::KEY_SOURCE] = $this->buildPaymentTokenSource(
                    (string) $sessionData[self::KEY_PAYMENT_TOKEN],
                    (string) ($sessionData[self::KEY_CUSTOMER][self::KEY_CUSTOMER_ID_COMMERCEHUB] ?? '')
                );
            }
            $merchantCountry = $this->getMerchantCountry();
            if ($merchantCountry) {
                $payload[self::KEY_DYNAMIC_DESCRIPTORS]['address'] = [self::KEY_COUNTRY => $merchantCountry];
            }
            if ($subMerchantId !== '') {
                $payload[self::KEY_DYNAMIC_DESCRIPTORS][self::KEY_SUB_MERCHANT_ID] = $subMerchantId;
            }
            return $payload;
        }
	/**
	 * Keep only the buyer fields sessions/create accepts; the frontend's Magento customer id is not one of them.
	 */
	private function buildCustomer($customerData): array {
		if (!is_array($customerData)) {
			return [];
		}
		$customer = array_intersect_key($customerData, array_flip(['firstName', 'lastName', 'email']));
		return array_filter($customer, function ($value) {
			return is_string($value) && trim($value) !== '';
		});
	}
	/**
	 * Build a PaymentToken source from the customer's own vault record; the browser only names the token,
	 * so a token that does not belong to the logged-in customer (set server-side by CreateSession) is rejected.
	 */
	private function buildPaymentTokenSource(string $tokenData, string $customerId): array {
		$token = $this->vaultUtils->getByGatewayToken($tokenData, self::CODE_PAYMENT_METHOD_COMMERCEHUB, $customerId);
		if (empty($token)) {
			throw new \Exception("Unable to locate payment token for Commercehub payment session with source.");
		}
		$details = json_decode($token[0]["details"], true);
		if (!is_array($details) || !isset($details["expirationDate"]) || strpos($details["expirationDate"], '/') === false) {
			throw new \Exception("Unable to locate payment token expiration date for Commercehub payment session with source.");
		}
		list($month, $year) = explode('/', $details["expirationDate"]);
		// CommerceHub requires a 4-digit year; older tokens may be stored with 2 digits
		if (strlen($year) === 2 && ctype_digit($year)) {
			$year = '20' . $year;
		}
		return [
			"sourceType" => self::PAYMENT_TOKEN_SOURCE_TYPE,
			"tokenData" => $tokenData,
			"tokenSource" => $details["tokenSource"] ?? "TRANSARMOR",
			"card" => ["expirationMonth" => $month, "expirationYear" => $year],
		];
	}
	/**
	 * Merchant's country (Store Information > Country), falling back to General > Default Country.
	 * The SDK rejects sdkData sessions whose config lacks dynamicDescriptors.address.country.
	 */
	private function getMerchantCountry() {
		return $this->scopeConfig->getValue('general/store_information/country_id', ScopeInterface::SCOPE_STORE)
			?: $this->scopeConfig->getValue('general/country/default', ScopeInterface::SCOPE_STORE);
	}

	/**
	 * Retreive base url of Magento store
	 *
	 * @return string
	 */
	private function getStoreBaseUrl() {
		return $this->storeManager->getStore()->getBaseUrl(\Magento\Framework\UrlInterface::URL_TYPE_WEB);
	}
	private function getMerchantId() {
		return $this->chConfig->getMerchantId();
	}
}
