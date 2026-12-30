;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;
;; Window Procedures
;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;
(define (local-storage)
  (js-ref window local-storage))

(define (session-storage)
  (js-ref window session-storage))

(define (set-timeout procedure delay-ms . args)
  (js-invoke window set-timeout 
    (js-closure 
      (lambda () (apply procedure args))) 
    delay-ms))

(define (clear-timeout id)
  (js-invoke window clear-timeout id))

(define (set-interval procedure delay-ms . args)
  (js-invoke window set-interval 
    (js-closure 
      (lambda () (apply procedure args))) 
    delay-ms))

(define (clear-interval id)
  (js-invoke window clear-interval id))


(define-macro (after delay-ms . body)
  `(set-timeout
    (lambda ()
      ,@body)
    ,delay-ms))


;;
;; Document and Element Manipulation
;;

(define (query-selector value . args)
    (cond [(null? args)
           (js-invoke document query-selector value)]
          [(and (null? (cdr args)) (string? (car args)))
           (js-invoke value query-selector (car args))]
          [else 
           (console-error 
            (format "query-selector: invalid arguments: ~a ~a" args))]))

(define (query-selector-all value . args)
  (cond [(null? args)
           (js-invoke document query-selector-all value)]
          [(and (null? (cdr args)) (string? (car args)))
           (js-invoke value query-selector-all (car args))]
          [else 
           (console-error 
            (format "query-selector-all: invalid arguments: ~a ~a" args))]))

(define (get-element-by-id id)
  (js-invoke document get-element-by-id id))

(define (get-elements/class-name class-name)
  (js-invoke document get-elements-by-class-name class-name))

(define (get-elements/tag-name tag-name)
  (js-invoke document get-elements-by-tag-name tag-name))

(define (closest-element element name)
  (js-invoke element closest name))

(define (element-matches? element name)
  (js-invoke element matches name))

(define (make-element tag)
  (js-invoke document create-element tag))

(define create-element make-element)

(define (remove-element! element)
  (js-invoke element remove))

(define (make-text-node node)
  (js-invoke document create-text-node node))

(define create-text-node make-text-node)

(define (make-document-fragment)
  (js-invoke document create-document-fragment))

(define create-document-fragment make-document-fragment)

(define-macro ($ spec . body)
  (let* ([id    (car spec)]
         [js-id (cond [(string? id) id]
                      [(symbol? id) (symbol->string id)]
                      [else         (console-error (format "$: invalid element id: ~a" id))])])
    `(js-invoke (get-element-by-id ,js-id) 
                ,@body)))

;;
;; Node Manipulation
;;

(define (append-child! parent child)
  (js-invoke parent append-child child))

(define (append-children! parent . children)
  (for-each 
    (lambda (child) 
      (append-child! parent child)) 
    children))

(define (prepend-child! parent child)
  (js-invoke parent prepend child))

(define (prepend-children! parent . children)
  (for-each 
    (lambda (child) 
      (prepend-child! parent child)) 
    (reverse children)))

(define (child-ref parent index)
  (js-invoke (js-ref parent child-nodes) item index))

(define (child-element-ref parent index)
  (js-invoke (js-ref parent children) item index))

(define (replace-child! parent old new)
  (js-invoke parent replace-child new old))

(define (remove-children! parent)
  (js-invoke parent replace-children))


(define (clone-node node . deep?)
  (cond [(null? deep?) 
         (js-invoke node clone-node #f)]
        [(and (null? (cdr deep?)) (boolean? (car deep?)))
         (js-invoke node clone-node (car deep?))]
        [else 
         (console-error 
          (format "clone-node: expected optional boolean: ~a" deep?))]))

;;
;; CSS Class Manipulation
;;

(define (css:add-class! element css-class)
  (js-invoke (js-ref element class-list) add css-class))

(define (css:remove-class! element css-class)
  (js-invoke (js-ref element class-list) remove css-class))

(define (css:toggle-class! element css-class . toggle?)
  (cond [(null? toggle?) 
         (js-invoke (js-ref element class-list) toggle css-class)]
        [(and (null? (cdr toggle?)) (boolean? (car toggle)))
         (js-invoke (js-ref element class-list) toggle css-class (car toggle?))]
        [else  
         (console-error 
          (format "css:toggle-class!: expected optional boolean: ~a" toggle?))]))

(define (css:has-class? element css-class)
  (js-invoke 
    (js-ref element class-list) contains css-class))


(define (css:replace-class! element old new)
  (js-invoke (js-ref element class-list) replace old new))


;;
;; Events
;;

(define (add-event-listener! source name procedure)
  (let ([listener (js-closure procedure)])
    (js-invoke source add-event-listener name listener)
    listener))

(define (remove-event-listener! source name listener)
  (js-invoke source remove-event-listener name listener))